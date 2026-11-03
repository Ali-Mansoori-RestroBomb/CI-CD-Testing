package com.restrobomb.chotu.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.lifecycle.LifecycleService
import androidx.lifecycle.lifecycleScope
import com.restrobomb.chotu.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Chotu's long-running half: owns the Bluetooth SCO link, the wake model, the
 * socket and audio playback (wired in later tasks).
 *
 * A foreground service is not optional here. The phone lives in an apron with
 * the screen locked, which Android treats as backgrounded — and a backgrounded
 * app may not hold the microphone. The `microphone` foreground-service type is
 * what buys that access back; `connectedDevice` additionally describes the
 * Bluetooth headset link. Both are declared in the manifest.
 *
 * START_STICKY so an OEM battery manager that kills us gets us restarted. That
 * is a mitigation, not a guarantee — MIUI/ColorOS/Funtouch kill aggressively,
 * and the practical answer is asking staff to exempt the app from battery
 * optimisation at install.
 */
class ChotuService : LifecycleService() {

    private var state: ServiceState = ServiceState.Idle

    private val config by lazy { com.restrobomb.chotu.data.Config(this) }
    private var sco: com.restrobomb.chotu.audio.ScoLink? = null
    private var mic: com.restrobomb.chotu.audio.MicSource? = null
    private var wake: com.restrobomb.chotu.wake.WakeEngine? = null
    private var player: com.restrobomb.chotu.audio.Player? = null
    private var flow: UtteranceFlow? = null

    /**
     * One per person checked in on this phone: their own session (token from their
     * own login), their own socket, their own voice session. A single-user phone
     * is simply a roster of one.
     */
    private class Presence(
        val person: com.restrobomb.chotu.data.Person,
        val session: com.restrobomb.chotu.data.SessionProvider,
        val socket: SocketIoClient,
    )
    private val presences = LinkedHashMap<String, Presence>()
    private val people by lazy { com.restrobomb.chotu.data.PeopleStore(this) }

    private var encoder: com.restrobomb.chotu.speaker.SpeakerEncoder? = null
    private val prints by lazy { com.restrobomb.chotu.speaker.PrintStore(this) }
    /** Whose voiceprint is being recorded right now, and its collector. */
    private var enrolling: Pair<com.restrobomb.chotu.data.Person, com.restrobomb.chotu.speaker.EnrolCollector>? = null
    private var enrolDeadline = 0L
    /** The state to go back to after enrolment. */
    private var beforeEnrol: ServiceState? = null

    /** Whose question the open reply window is for (null: none open). */
    @Volatile private var replyFor: String? = null

    /**
     * Speech-end detection, deliberately crude for v1: once woken, capture until a
     * short run of quiet. The web client uses a VAD; here the wake word has already
     * told us someone is addressing Chotu, so silence is a good enough terminator
     * and it avoids shipping a second model.
     */
    private val captured = ArrayList<Float>(MODEL_RATE * 6)
    private var capturing = false
    /** F6: Chotu spoke while this capture ran — its transcript would hold the whisper. */
    private var ttsDuringCapture = false
    private var quietFrames = 0
    private var lastWhisperAudio: String? = null
    private val reply = ReplyListener()
    /** F6 (#176): open between "table chalu kar do" and the punch, when the store has guest-assist. */
    private val guestWindow = GuestWindow()
    /** Speech onset inside the guest window — same rules as the reply listener, no arming. */
    private val guestOnset = ReplyListener()
    private val bandProbe = com.restrobomb.chotu.audio.BandProbe()

    /** True from the moment a start is under way, so a second START cannot double the pipeline. */
    private var pipelineStarting = false
    private var lastSco: com.restrobomb.chotu.audio.ScoState = com.restrobomb.chotu.audio.ScoState.Off

    private fun startPipeline() {
        if (pipelineStarting || player != null) { syncRoster(); return }
        if (androidx.core.content.ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO)
            != android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            updateState(ServiceState.Failed("allow the microphone"))
            return
        }
        if (people.all().isEmpty()) {
            updateState(ServiceState.Failed("sign in on the dashboard first"))
            return
        }
        pipelineStarting = true
        buildPipeline()
        pipelineStarting = false
        syncRoster()
    }

    private var headsetButton: com.restrobomb.chotu.audio.HeadsetButton? = null
    @Volatile private var pressedAt = 0L
    /** From the press itself, before the player has started: the ack is not the person talking. */
    @Volatile private var pressAckPlaying = false
    private val pushToTalk = PushToTalk(waitMs = PRESS_WAIT_MS)

    private fun buildPipeline() {
        player = com.restrobomb.chotu.audio.Player(
            playClip = { tag ->
                when {
                    tag.startsWith("asset:") ->
                        runCatching {
                            assets.open("lines/${tag.removePrefix("asset:")}.wav")
                                .use { com.restrobomb.chotu.audio.AudioOut.playWav(it.readBytes()) }
                        }
                    tag.startsWith("audio:") ->
                        lastWhisperAudio?.let { com.restrobomb.chotu.audio.AudioOut.playBase64Wav(it) }
                    tag.startsWith("file:") ->
                        runCatching { com.restrobomb.chotu.audio.AudioOut.playWav(java.io.File(tag.removePrefix("file:")).readBytes()) }
                }
            },
            hasAsset = { runCatching { assets.open("lines/$it.wav").close() }.isSuccess },
            stopClip = { com.restrobomb.chotu.audio.AudioOut.stopNow() },
        )

        val wakeSession = com.restrobomb.chotu.wake.OnnxWakeSession.fromAsset(this)
        wake = com.restrobomb.chotu.wake.WakeEngine(
            session = wakeSession,
            windowSamples = MODEL_RATE,
            threshold = WAKE_THRESHOLD,
            onWake = {
                // #267 barge-in: "Suno Chotu" while Chotu is talking means the captain has
                // something new. He stops mid-line, drops what was queued, and the command
                // that follows is captured like any other — no waiting for him to finish.
                if (player?.interrupt() == true) {
                    android.util.Log.i(TAG, "barge-in: wake word over Chotu — stopped speaking")
                }
                flow?.onWake(System.currentTimeMillis())
                capturing = true
                ttsDuringCapture = false
                captured.clear()
                quietFrames = 0
            },
        )

        flow = UtteranceFlow(
            post = { pcm -> lifecycleScope.launch(Dispatchers.IO) { postUtterance(pcm) } },
            isWakeReady = { wake?.ready == true },
            isSpeaking = { player?.isSpeaking == true },
            postGuest = { pcm -> lifecycleScope.launch(Dispatchers.IO) { postGuest(pcm) } },
            isGuestWindowOpen = { guestWindow.isOpen(System.currentTimeMillis()) },
        )

        // 3 MB model: load off the main thread. Until it is ready a shared phone
        // cannot tell voices apart and asks "Kaun bol raha hai?" — never guesses.
        lifecycleScope.launch(Dispatchers.IO) { encoder = com.restrobomb.chotu.speaker.SpeakerEncoder.fromAsset(this@ChotuService) }
        identifySpeaker = { pcm, here -> identifyAmong(pcm, here) }

        startAudio()
        // The wake word's fallback (#161). Android delivers these on the main thread and
        // the capture belongs to the mic thread, so a press is only noted here.
        headsetButton = com.restrobomb.chotu.audio.HeadsetButton(this) { pressedAt = System.currentTimeMillis() }
    }

    /** Which audio path voice arrives on right now — prints are compared like for like. */
    private fun channelNow() =
        if (lastSco is com.restrobomb.chotu.audio.ScoState.On) "sco16k" else "mic16k"

    private fun identifyAmong(
        pcm: FloatArray,
        here: List<com.restrobomb.chotu.data.Person>,
    ): com.restrobomb.chotu.data.Person? {
        val vec = encoder?.embed(pcm) ?: return null
        val candidates = prints.all().filterKeys { id -> here.any { it.staffId == id } }
        val id = com.restrobomb.chotu.speaker.identify(vec, candidates, channelNow())
        android.util.Log.i(
            TAG,
            "who spoke: ${id.staffId ?: "not sure"} (best %.2f, next %.2f, %d enrolled here)"
                .format(id.best, id.runnerUp, candidates.size),
        )
        return here.firstOrNull { it.staffId == id.staffId }
    }

    /** Start recording [staffId]'s voiceprint through whatever route is live now. */
    private fun startEnrol(staffId: String) {
        val p = presences[staffId]?.person ?: people.all().firstOrNull { it.staffId == staffId } ?: return
        capturing = false
        captured.clear()
        beforeEnrol = state.takeUnless { it is ServiceState.Enrolling }
        abandonCapture()
        enrolling = p to com.restrobomb.chotu.speaker.EnrolCollector()
        enrolDeadline = System.currentTimeMillis() + ENROL_TIMEOUT_MS
        updateState(ServiceState.Enrolling(p.name.ifBlank { "your" }, 0))
    }

    private fun endEnrol(message: String?) {
        enrolling = null
        (beforeEnrol ?: ServiceState.Listening).let(::updateState)
        beforeEnrol = null
        message?.let { android.util.Log.i(TAG, it) }
    }

    /** Embed the clips, keep the print here, upload it with that person's own login. */
    private fun finishEnrol(p: com.restrobomb.chotu.data.Person, clips: List<FloatArray>) {
        val channel = channelNow()
        lifecycleScope.launch(Dispatchers.IO) {
            val enc = encoder ?: com.restrobomb.chotu.speaker.SpeakerEncoder.fromAsset(this@ChotuService)?.also { encoder = it }
            val vecs = clips.mapNotNull { enc?.embed(it) }
            if (vecs.size < clips.size) {
                launch(Dispatchers.Main) { endEnrol("enrol failed for ${p.name}: encoder unavailable") }
                return@launch
            }
            val print = com.restrobomb.chotu.speaker.averagePrint(vecs)
            prints.put(p.staffId, com.restrobomb.chotu.speaker.Print(channel, print))
            val uploaded = uploadPrint(p, print, channel)
            launch(Dispatchers.Main) {
                player?.play(Whisper(mode = "device", lineId = "ack_ok"))
                endEnrol("voiceprint saved for ${p.name} on $channel (uploaded=$uploaded)")
            }
        }
    }

    private fun uploadPrint(p: com.restrobomb.chotu.data.Person, v: FloatArray, channel: String): Boolean = runCatching {
        val body = org.json.JSONObject()
            .put("label", p.name.ifBlank { "Staff" })
            .put("channel", channel)
            .put("dim", v.size)
            .put("vector", org.json.JSONArray().apply { v.forEach { put(it.toDouble()) } })
        val conn = (java.net.URL("${config.serverUrl}/api/v1/restaurants/me/voice/enrollments")
            .openConnection() as java.net.HttpURLConnection).apply {
            requestMethod = "POST"; doOutput = true; connectTimeout = 8000; readTimeout = 15000
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Cookie", "${com.restrobomb.chotu.data.AUTH_COOKIE}=${cookieFor(p)}")
        }
        conn.outputStream.use { it.write(body.toString().toByteArray()) }
        val ok = conn.responseCode in 200..299
        if (!ok) android.util.Log.w(TAG, "print upload for ${p.name}: HTTP ${conn.responseCode}")
        conn.disconnect()
        ok
    }.getOrDefault(false)

    /** The cookie to act as [p] with: the WebView's live one if it is them (fresher), else theirs from check-in. */
    private fun cookieFor(p: com.restrobomb.chotu.data.Person): String {
        if (p.staffId == config.webPersonId) {
            com.restrobomb.chotu.data.authCookieValue(
                android.webkit.CookieManager.getInstance().getCookie(config.serverUrl),
            )?.let { return it }
        }
        return p.cookie
    }

    /**
     * Bring the live presences in line with who is checked in: connect newcomers,
     * disconnect whoever checked out. Token fetches are network calls, so off the
     * main thread.
     */
    private fun syncRoster() {
        val roster = people.all()
        val wanted = roster.map { it.staffId }.toSet()
        presences.keys.filter { it !in wanted }.forEach { id ->
            presences.remove(id)?.socket?.disconnect()
            android.util.Log.i(TAG, "checked out: $id")
        }
        for (p in roster.filter { it.staffId !in presences }) {
            val session = com.restrobomb.chotu.data.SessionProvider(
                config.serverUrl,
                cookieFor = { _ -> "${com.restrobomb.chotu.data.AUTH_COOKIE}=${cookieFor(p)}" },
            )
            lifecycleScope.launch {
                val token = kotlinx.coroutines.withContext(Dispatchers.IO) { session.ensureToken()?.value }
                if (token == null) {
                    android.util.Log.w(TAG, "no session for ${p.name} — their login has expired; check in again")
                    if (presences.isEmpty()) updateState(ServiceState.Failed("sign in on the dashboard first"))
                    return@launch
                }
                if (presences.containsKey(p.staffId)) return@launch
                val socket = SocketIoClient(
                    serverUrl = config.serverUrl,
                    token = token,
                    // Refreshed from THIS person's login before every reconnect.
                    tokenProvider = { session.ensureToken()?.value },
                    deviceId = config.deviceId,
                    stationName = config.stationName,
                    onWhisper = { whisper -> onWhisperFor(p, whisper) },
                    // Pushed on every register, so it arrives on the socket's thread.
                    onPrefs = { output -> android.os.Handler(mainLooper).post { onPrefs(output) } },

                    onConn = { conn ->
                        android.os.Handler(mainLooper).post {
                            when (conn) {
                                SocketIoClient.ConnState.Connected ->
                                    android.util.Log.i(
                                        TAG,
                                        "voice socket connected for ${p.name}",
                                    )

                                SocketIoClient.ConnState.Disconnected ->
                                    android.util.Log.w(
                                        TAG,
                                        "voice socket disconnected for ${p.name}",
                                    )

                                is SocketIoClient.ConnState.Failed -> {
                                    android.util.Log.e(
                                        TAG,
                                        "voice socket failed for ${p.name}: ${conn.reason}",
                                    )
                                    updateState(ServiceState.Failed(conn.reason))
                                }
                            }
                        }
                    },
                    onGuestWindowClose = { table -> guestWindow.closeFor(table) },
                ).also { it.connect() }

                presences[p.staffId] = Presence(p, session, socket)
                android.util.Log.i(TAG, "checked in: ${p.name} (${presences.size} on this phone)")
                launch(Dispatchers.IO) { ensureNameClip(p) }
            }
        }
    }

    private fun nameClip(staffId: String) = java.io.File(java.io.File(filesDir, "names").apply { mkdirs() }, "$staffId.wav")

    /** "Rajesh," rendered once per person, so a shared phone can say whom a line is for. */
    private fun ensureNameClip(p: com.restrobomb.chotu.data.Person) {
        val file = nameClip(p.staffId)
        if (file.exists() || p.name.isBlank()) return
        runCatching {
            val conn = (java.net.URL("${config.serverUrl}/api/v1/restaurants/${p.restaurantId}/floor/voice/speak")
                .openConnection() as java.net.HttpURLConnection).apply {
                requestMethod = "POST"; doOutput = true; connectTimeout = 8000; readTimeout = 15000
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("Cookie", "${com.restrobomb.chotu.data.AUTH_COOKIE}=${cookieFor(p)}")
            }
            conn.outputStream.use { it.write(org.json.JSONObject().put("text", "${p.name.split(' ').first()},").toString().toByteArray()) }
            if (conn.responseCode in 200..299) {
                val b64 = org.json.JSONObject(conn.inputStream.bufferedReader().readText()).optString("audioBase64")
                if (b64.isNotEmpty()) file.writeBytes(android.util.Base64.decode(b64, android.util.Base64.DEFAULT))
            } else {
                android.util.Log.w(TAG, "name clip for ${p.name}: HTTP ${conn.responseCode}")
            }
            conn.disconnect()
        }.onFailure { android.util.Log.w(TAG, "name clip for ${p.name} failed: ${it.message}") }
    }

    private fun onWhisperFor(p: com.restrobomb.chotu.data.Person, whisper: Whisper) {
        // Player's playClip contract is a tag, not a payload; stash the audio
        // for the tts branch to pick up. Safe because Player serialises lines.
        lastWhisperAudio = whisper.audio
        // A question: listen for the answer with no wake word — and remember whose.
        whisper.replyWindowSec?.let {
            replyFor = p.staffId
            reply.open(System.currentTimeMillis(), it * 1000L)
        }
        // On a shared phone every line says whom it is for.
        if (presences.size > 1) {
            val clip = nameClip(p.staffId)
            if (clip.exists()) player?.play(Whisper(mode = "file", lineId = clip.absolutePath))
        }
        player?.play(whisper)
    }

    /**
     * Who spoke this utterance. One person on the phone: them. Several: the
     * voiceprint decides (slice C); until it can, nobody — and the caller asks
     * "Kaun bol raha hai?" rather than crediting the wrong person.
     */
    private fun speakerOf(pcm: FloatArray): com.restrobomb.chotu.data.Person? {
        val here = presences.values.map { it.person }
        if (here.size == 1) return here.first()
        return identifySpeaker?.invoke(pcm, here)
    }

    /** Slice C plugs voiceprint identification in here. */
    private var identifySpeaker: ((FloatArray, List<com.restrobomb.chotu.data.Person>) -> com.restrobomb.chotu.data.Person?)? = null

    private fun postUtterance(pcm: FloatArray) {
        val speaker = speakerOf(pcm)
        if (speaker == null) {
            android.util.Log.i(TAG, "shared phone: could not tell who spoke — asking")
            askWho()
            return
        }
        val poster = UtterancePoster(
            baseUrl = config.serverUrl,
            sessionCookie = { cookieFor(speaker) },
            restaurantId = speaker.restaurantId,
        )
        // Stores on the server draft work with the screen locked. Others answer that they
        // are not, and the phone asks again later in case the store has been switched over.
        if (System.currentTimeMillis() >= turnRouteRetryAt) {
            when (val result = poster.postTurn(pcm, config.deviceId)) {
                is TurnResult.Spoken -> { applyTurn(result, speaker); return }
                TurnResult.VoiceOff -> { onVoiceOff(); return }
                TurnResult.Failed -> {
                    // It may not have gone through: silence would read as "done".
                    player?.play(Whisper(mode = "device", lineId = "ack_not_understood"))
                    return
                }
                TurnResult.DraftOff -> turnRouteRetryAt = System.currentTimeMillis() + TURN_ROUTE_RETRY_MS
            }
        }
        applyAction(poster.post(pcm), speaker)
    }

    /** When to next try the server draft on a store that said it does not use it. */
    @Volatile private var turnRouteRetryAt = 0L

    private fun applyTurn(result: TurnResult.Spoken, speaker: com.restrobomb.chotu.data.Person) {
        android.util.Log.i(TAG, "turn: ${result.whispers.map { it.lineId }}")
        result.guestWindow?.let { (table, maxSec) ->
            guestWindow.open(table, speaker.staffId, System.currentTimeMillis(), maxSec)
        }
        if (result.guestWindowClosed) guestWindow.close()
        result.whispers.forEach { onWhisperFor(speaker, it) }
    }

    /** The store's voice master switch is off: stop listening, and say why on the notification. */
    private fun onVoiceOff() {
        android.util.Log.i(TAG, "voice is off for this store — stopping")
        lifecycleScope.launch(Dispatchers.Main) {
            stopPipeline()
            updateState(ServiceState.Failed("Voice is off for this store. Ask the owner to turn it on."))
        }
    }

    /**
     * F6: guest speech is posted as the captain who opened the window. It is never
     * run through speaker identification — a guest is not enrolled, and asking
     * "Kaun bol raha hai?" at the table is exactly wrong.
     */
    private fun postGuest(pcm: FloatArray) {
        val owner = guestWindow.staffId ?: return
        val captain = presences[owner]?.person ?: return
        val suggested = UtterancePoster(
            baseUrl = config.serverUrl,
            sessionCookie = { cookieFor(captain) },
            restaurantId = captain.restaurantId,
        ).postGuest(pcm)
        android.util.Log.i(TAG, "guest question -> suggested=$suggested")
    }

    /** "Kaun bol raha hai?" — and listen again briefly for the same question's answer. */
    private fun askWho() {
        player?.play(Whisper(mode = "device", lineId = "ask_who"))
        if (replyFor != null) reply.open(System.currentTimeMillis(), ASK_WHO_WINDOW_MS)
    }

    private val audioManager get() = getSystemService(Context.AUDIO_SERVICE) as android.media.AudioManager
    private fun outputPref() = com.restrobomb.chotu.audio.VoiceOutput.parse(config.voiceOutput)

    /**
     * Opens the audio path the logged-in person chose. Loudspeaker mode never
     * touches Bluetooth; otherwise the earpiece link is tried and, without one,
     * [com.restrobomb.chotu.audio.planRoute] decides loudspeaker vs call speaker.
     */
    private fun startAudio() {
        val pref = outputPref()
        if (pref == com.restrobomb.chotu.audio.VoiceOutput.SPEAKER) {
            lastSco = com.restrobomb.chotu.audio.ScoState.Off
            com.restrobomb.chotu.audio.Loudspeaker.set(audioManager, true)
            updateState(ServiceState.ListeningOnPhone(loud = true, chosen = true))
            restartMic()
            return
        }
        sco = com.restrobomb.chotu.audio.ScoLink(this, audioManager) { scoState ->
            lastSco = scoState
            when (scoState) {
                is com.restrobomb.chotu.audio.ScoState.On -> {
                    bandProbe.reset()
                    com.restrobomb.chotu.audio.Loudspeaker.set(audioManager, false)
                    updateState(ServiceState.Listening)
                    // A recorder opened on the phone mic keeps that route; reopen it
                    // so the input really moves to the earpiece.
                    restartMic()
                }
                com.restrobomb.chotu.audio.ScoState.NoHeadset -> {
                    val route = com.restrobomb.chotu.audio.planRoute(outputPref(), headsetLinked = false)
                    com.restrobomb.chotu.audio.Loudspeaker.set(audioManager, route.loudspeaker)
                    updateState(ServiceState.ListeningOnPhone(loud = route.loudspeaker))
                    restartMic()
                }
                is com.restrobomb.chotu.audio.ScoState.Failed ->
                    updateState(ServiceState.Failed(scoState.reason))
                else -> Unit
            }
        }.also { it.acquire() }
    }

    private fun stopAudio() {
        mic?.stop(); mic = null
        sco?.release(); sco = null
        com.restrobomb.chotu.audio.Loudspeaker.set(audioManager, false)
    }

    /** The person changed where Chotu speaks — reroute now, not at the next restart. */
    private fun onPrefs(output: String) {
        val changed = output != config.voiceOutput
        config.voiceOutput = output
        if (!changed || presences.isEmpty()) return
        android.util.Log.i(TAG, "voice output → $output; rerouting")
        stopAudio()
        startAudio()
    }

    private fun restartMic() {
        if (state == ServiceState.Muted) return
        mic?.stop(); mic = null
        startMic()
    }


private fun startMic() {
    if (mic != null) return

    try {
        mic = com.restrobomb.chotu.audio.MicSource(
            onFrame = { frame -> onFrame(frame) },
            onError = {
                android.os.Handler(mainLooper).post {
                    updateState(ServiceState.Failed(it))
                }
            },
        ).also { it.start() }

        // If Bluetooth routing is still pending, don't leave the
        // notification stuck on Connecting while the phone mic is active.
        if (state == ServiceState.Connecting) {
            val route = com.restrobomb.chotu.audio.planRoute(
                outputPref(),
                headsetLinked = false,
            )
            updateState(
                ServiceState.ListeningOnPhone(
                    loud = route.loudspeaker,
                    chosen = outputPref() ==
                        com.restrobomb.chotu.audio.VoiceOutput.SPEAKER,
                ),
            )
        }
    } catch (e: Exception) {
        android.util.Log.e(TAG, "Failed to start microphone", e)
        updateState(
            ServiceState.Failed(
                e.message ?: "Could not start microphone",
            ),
        )
    }
}


    private fun onFrame(frame: FloatArray) {
        val now = System.currentTimeMillis()
        // Taken first, so a press while enrolling or muted is dropped rather than firing
        // when frames next reach here, long after anyone meant it.
        val pressAt = pressedAt
        if (pressAt != 0L) {
            pressedAt = 0L
            if (enrolling == null && now - pressAt < PRESS_STALE_MS) onHeadsetPress(now)
        }
        enrolling?.let { (p, collector) ->
            // While a voiceprint is being recorded, nothing else listens: the
            // person is talking to enrol, not addressing Chotu.
            if (player?.isSpeaking == true) return
            if (now > enrolDeadline) { android.os.Handler(mainLooper).post { endEnrol("enrol timed out for ${p.name}") }; return }
            val before = collector.clipsDone
            val clips = collector.feed(frame)
            if (clips != null) {
                enrolling = null
                android.os.Handler(mainLooper).post { finishEnrol(p, clips) }
            } else if (collector.clipsDone != before) {
                android.os.Handler(mainLooper).post { updateState(ServiceState.Enrolling(p.name.ifBlank { "your" }, collector.clipsDone)) }
            }
            return
        }
        wake?.feed(frame, now)
        if (lastSco is com.restrobomb.chotu.audio.ScoState.On && player?.isSpeaking != true) {
            bandProbe.feed(frame)?.let { v ->
                android.util.Log.i(
                    "ChotuBand",
                    "earpiece band MEASURED: ${v.band.label} — " +
                        "${"%.2f".format(v.highBandShare * 100)}% of speech energy above 4 kHz " +
                        "over ${v.speechFrames} speech frames",
                )
            }
        }
        if (!capturing) {
            // The answer to a question Chotu just asked starts recording by itself,
            // lead-in included, so "ho gaya" keeps its "ho".
            val speaking = player?.isSpeaking == true
            val replyRoll = reply.feed(frame, now, chotuSpeaking = speaking)
            if (replyRoll != null) {
                flow?.onReplyStart(now)
                startCapture(replyRoll)
                android.util.Log.i(TAG, "answer started — recording the reply (no wake word needed)")
                return
            }
            // F6: inside a guest window, any speech starts a capture WITHOUT arming —
            // UtteranceFlow then sends it to the guest route unless a wake word fired.
            // Without the wake engine the phone cannot tell addressed from not, so the
            // window must not start captures (they would fall through to the command route).
            if (shouldStartGuestCapture(wake?.ready == true, guestWindow.isOpen(now))) {
                if (!guestOnset.isOpen(now)) guestOnset.open(now, guestWindow.msLeft(now))
                val guestRoll = guestOnset.feed(frame, now, chotuSpeaking = speaking) ?: return
                startCapture(guestRoll)
            }
            return
        }

        val chotuTalking = player?.isSpeaking == true || pressAckPlaying
        if (chotuTalking) ttsDuringCapture = true
        frame.forEach { captured.add(it) }
        val rms = kotlin.math.sqrt(frame.sumOf { (it * it).toDouble() } / frame.size)
        when (pushToTalk.onFrame(speech = rms >= SILENCE_RMS && !chotuTalking, nowMs = now)) {
            PushToTalk.Frame.WAITING -> {
                // Keep only a moment of lead-in, so the wait does not use up the time
                // allowed for the speech itself.
                val extra = captured.size - PRESS_LEAD_IN_SAMPLES
                if (extra > 0) captured.subList(0, extra).clear()
                return
            }
            PushToTalk.Frame.NOTHING_SAID -> {
                android.util.Log.i(TAG, "headset press: nothing said, nothing sent")
                capturing = false
                captured.clear()
                // The press was for one utterance that never came. Left armed, the next
                // thing overheard would go to the order as if addressed to Chotu.
                flow?.disarm()
                return
            }
            // Armed here, not at the press, so the window is the same as after a wake word.
            PushToTalk.Frame.STARTED -> flow?.onWake(now)
            PushToTalk.Frame.NORMAL -> Unit
        }
        quietFrames = if (rms < SILENCE_RMS) quietFrames + 1 else 0

        val tooLong = captured.size > MODEL_RATE * MAX_UTTERANCE_SEC
        if (quietFrames >= QUIET_FRAMES_TO_END || tooLong) {
            capturing = false
            flow?.onSpeechEnd(captured.toFloatArray(), System.currentTimeMillis(), heardChotu = ttsDuringCapture)
            captured.clear()
        }
    }

    /** Runs on the mic thread. Same path as a wake word, plus waiting for the first word. */
    private fun onHeadsetPress(now: Long) {
        // Already listening, or the person muted Chotu: a press must not undo that.
        if (capturing || state == ServiceState.Muted || !pushToTalk.press(now)) return
        android.util.Log.i(TAG, "headset press: listening")
        pushToTalk.startWaiting(now)
        startCapture(emptyList())
        // The screen is off and in a pocket: this is the only sign the press registered.
        pressAckPlaying = true
        lifecycleScope.launch(Dispatchers.IO) {
            try {
                player?.play(Whisper(mode = "device", lineId = "ack_ok"))
            } finally {
                pressAckPlaying = false
            }
        }
    }

    /** Mute, enrolment or stop cut a capture off: nothing it armed may outlive it. */
    private fun abandonCapture() {
        pushToTalk.cancel()
        flow?.disarm()
        capturing = false
    }

    private fun startCapture(preRoll: List<FloatArray>) {
        capturing = true
        ttsDuringCapture = false
        captured.clear()
        quietFrames = 0
        preRoll.forEach { f -> f.forEach { captured.add(it) } }
    }


    private fun applyAction(
        action: VoiceAction?,
        speaker: com.restrobomb.chotu.data.Person? = null,
    ) {
        android.util.Log.i(TAG, "action=${action?.action}")
        if (action == null) return

        // F6 (#176): manage the guest window for table and floor actions.
        when (action.action) {
            "open_table" -> {
                val gw = guestWindowOf(action.raw)
                if (gw != null && speaker != null) {
                    guestWindow.open(
                        gw.first,
                        speaker.staffId,
                        System.currentTimeMillis(),
                        gw.second,
                    )
                } else {
                    guestWindow.close()
                }
            }
            "punch", "cancel_order" -> guestWindow.close()
        }

        // Navigation actions use the existing navigation flow.
        val nav = com.restrobomb.chotu.ui.navForAction(action, config.restaurantId)
        if (nav != null) {
            val navigationScript =
                com.restrobomb.chotu.ui.stashAndNavigateScript(nav, config.restaurantId)
            com.restrobomb.chotu.ui.WebAppActivity.runScript(this, navigationScript)
            return
        }

        // Forward cart and other non-navigation actions to the existing POS handler.
        val rawAction = action.raw?.optJSONObject("action")
            ?: org.json.JSONObject().put("action", action.action)

        val payload = org.json.JSONObject()
            .put("action", rawAction)
            .put("transcript", action.transcript ?: "")
            .toString()

        val script =
            "window.dispatchEvent(new CustomEvent('chotu:action',{detail:JSON.parse(${org.json.JSONObject.quote(payload)})}));"

        com.restrobomb.chotu.ui.WebAppActivity.runScript(this, script)
    }


    private fun stopPipeline() {
        headsetButton?.release(); headsetButton = null
        pressedAt = 0L
        abandonCapture()
        stopAudio()
        wake?.close(); wake = null
        presences.values.forEach { it.socket.disconnect() }
        presences.clear()
        guestWindow.close()
        player = null
        capturing = false
        captured.clear()
        pipelineStarting = false
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        startForeground(NOTIFICATION_ID, buildNotification(ServiceState.Connecting))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        super.onStartCommand(intent, flags, startId)
        when (intent?.action) {
            ACTION_STOP -> {
                stopPipeline()
                updateState(ServiceState.Idle)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_MUTE -> {
                mic?.stop(); mic = null
                abandonCapture()
                updateState(ServiceState.Muted)
            }
            ACTION_UNMUTE -> {
                // Back to whichever input is live, not always "earpiece".
                val onPhone = lastSco !is com.restrobomb.chotu.audio.ScoState.On
                startMic()
                updateState(
                    if (!onPhone) ServiceState.Listening
                    else {
                        val pref = outputPref()
                        val route = com.restrobomb.chotu.audio.planRoute(pref, headsetLinked = false)
                        ServiceState.ListeningOnPhone(
                            loud = route.loudspeaker,
                            chosen = pref == com.restrobomb.chotu.audio.VoiceOutput.SPEAKER,
                        )
                    },
                )
            }
            ACTION_ENROL -> {
                intent.getStringExtra(EXTRA_STAFF_ID)?.let(::startEnrol)
            }
            ACTION_ROSTER -> {
                // Someone checked in or out: connect / disconnect just them.
                if (player == null) startPipeline() else syncRoster()
            }
            ACTION_SPEAKING -> {
                val ms = intent.getIntExtra(EXTRA_SPEAKING_MS, 0)
                if (ms > 0) presences[config.webPersonId]?.socket?.notifySpeaking(ms)
            }
            else -> {
                updateState(ServiceState.Connecting)
                startPipeline()
            }
        }
        return START_STICKY
    }

    /** Single place state changes, so the notification can never drift from reality. */
    fun updateState(next: ServiceState) {
        state = next
        notificationManager().notify(NOTIFICATION_ID, buildNotification(next))
    }

    private fun notificationManager() =
        getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Chotu",
            // LOW: persistent and silent. This notification is a status light, not
            // an alert — buzzing all shift would get the app uninstalled.
            NotificationManager.IMPORTANCE_LOW,
        ).apply { description = "Shows whether Chotu is listening" }
        notificationManager().createNotificationChannel(channel)
    }

    private fun buildNotification(state: ServiceState): Notification {
        val launch = packageManager.getLaunchIntentForPackage(packageName)
        val pending = launch?.let {
            PendingIntent.getActivity(
                this, 0, it,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Chotu")
            .setContentText(notificationTextFor(state))
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setContentIntent(pending)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    companion object {
        private const val PRESS_WAIT_MS = 5_000L
        private const val PRESS_STALE_MS = 1_000L
        private const val TURN_ROUTE_RETRY_MS = 5 * 60 * 1000L
        const val CHANNEL_ID = "chotu_status"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START = "com.restrobomb.chotu.START"
        const val ACTION_STOP = "com.restrobomb.chotu.STOP"
        const val ACTION_MUTE = "com.restrobomb.chotu.MUTE"
        const val ACTION_UNMUTE = "com.restrobomb.chotu.UNMUTE"
        const val ACTION_SPEAKING = "com.restrobomb.chotu.SPEAKING"
        const val ACTION_ROSTER = "com.restrobomb.chotu.ROSTER"
        const val ACTION_ENROL = "com.restrobomb.chotu.ENROL"
        const val EXTRA_STAFF_ID = "staffId"
        const val EXTRA_SPEAKING_MS = "speakingMs"

        /** The dashboard saw the user talking or typing — defer routine whispers. */
        fun reportSpeaking(context: Context, forMs: Int) {
            context.startService(
                Intent(context, ChotuService::class.java)
                    .setAction(ACTION_SPEAKING)
                    .putExtra(EXTRA_SPEAKING_MS, forMs),
            )
        }

        private const val TAG = "ChotuService"
        private const val MODEL_RATE = 16000
        private const val PRESS_LEAD_IN_SAMPLES = MODEL_RATE / 2
        /** Conservative until measured in a real kitchen; metrics.md's 0.30 is superseded. */
        private const val WAKE_THRESHOLD = 0.7f
        private const val SILENCE_RMS = 0.01
        /** ~5 quiet frames at 1024 samples ≈ 320 ms — long enough to survive a pause mid-sentence. */
        private const val QUIET_FRAMES_TO_END = 5
        private const val MAX_UTTERANCE_SEC = 8
        /** After "Kaun bol raha hai?", how long the same question stays answerable. */
        private const val ASK_WHO_WINDOW_MS = 10_000L

        /** Give a voiceprint up to a minute of speech before giving up. */
        private const val ENROL_TIMEOUT_MS = 60_000L

        /** Record [staffId]'s voiceprint on this phone. */
        fun enrol(context: Context, staffId: String) {
            context.startService(Intent(context, ChotuService::class.java).setAction(ACTION_ENROL).putExtra(EXTRA_STAFF_ID, staffId))
        }

        /** Someone checked in or out on this phone. */
        fun rosterChanged(context: Context) {
            val i = Intent(context, ChotuService::class.java).setAction(ACTION_ROSTER)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(i) else context.startService(i)
        }

        fun start(context: Context) {
            val i = Intent(context, ChotuService::class.java).setAction(ACTION_START)
            // startForegroundService, not startService — required from API 26, and
            // we must reach startForeground() within a few seconds or Android kills us.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(i)
            } else {
                context.startService(i)
            }
        }
    }
}
