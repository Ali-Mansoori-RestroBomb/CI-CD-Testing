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
    private var socket: SocketIoClient? = null
    private var player: com.restrobomb.chotu.audio.Player? = null
    private var flow: UtteranceFlow? = null
    private var poster: UtterancePoster? = null

    /**
     * Speech-end detection, deliberately crude for v1: once woken, capture until a
     * short run of quiet. The web client uses a VAD; here the wake word has already
     * told us someone is addressing Chotu, so silence is a good enough terminator
     * and it avoids shipping a second model.
     */
    private val captured = ArrayList<Float>(MODEL_RATE * 6)
    private var capturing = false
    private var quietFrames = 0
    private var lastWhisperAudio: String? = null
    private val reply = ReplyListener()
    private val bandProbe = com.restrobomb.chotu.audio.BandProbe()
    private var sessionProvider: com.restrobomb.chotu.data.SessionProvider? = null

    /** True from the moment a start is under way, so a second START cannot double the pipeline. */
    private var pipelineStarting = false
    private var lastSco: com.restrobomb.chotu.audio.ScoState = com.restrobomb.chotu.audio.ScoState.Off

    private fun startPipeline() {
        if (pipelineStarting || socket != null) return
        if (androidx.core.content.ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO)
            != android.content.pm.PackageManager.PERMISSION_GRANTED
        ) {
            updateState(ServiceState.Failed("allow the microphone"))
            return
        }
        pipelineStarting = true
        // No native login: the WebView signed in on the real dashboard and left an
        // auth cookie, which /auth/socket-token exchanges for a bearer token. That is
        // a network call, so it runs off the main thread — on it, Android throws
        // NetworkOnMainThreadException (message: null) and voice never starts.
        val session = com.restrobomb.chotu.data.SessionProvider(config.serverUrl)
        lifecycleScope.launch {
            val token = kotlinx.coroutines.withContext(Dispatchers.IO) { session.ensureToken()?.value }
            if (token == null) {
                pipelineStarting = false
                updateState(ServiceState.Failed("sign in on the dashboard first"))
                return@launch
            }
            sessionProvider = session
            buildPipeline(token)
            pipelineStarting = false
        }
    }

    private fun buildPipeline(token: String) {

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
                }
            },
            hasAsset = { runCatching { assets.open("lines/$it.wav").close() }.isSuccess },
        )

        socket = SocketIoClient(
            serverUrl = config.serverUrl,
            token = token,
            // Refreshed from the dashboard's login cookie before every reconnect.
            tokenProvider = { sessionProvider?.ensureToken()?.value },
            deviceId = config.deviceId,
            stationName = config.stationName,
            onWhisper = { whisper ->
                // Player's playClip contract is a tag, not a payload; stash the audio
                // for the tts branch to pick up. Safe because Player serialises lines.
                lastWhisperAudio = whisper.audio
                // A question: listen for the answer with no wake word. Opened before
                // playback; ReplyListener ignores everything until Chotu has finished.
                whisper.replyWindowSec?.let { reply.open(System.currentTimeMillis(), it * 1000L) }
                player?.play(whisper)
            },
            // Pushed on every register, so it arrives on the socket's thread.
            onPrefs = { output -> android.os.Handler(mainLooper).post { onPrefs(output) } },
            onConn = { conn ->
                if (conn is SocketIoClient.ConnState.Failed) {
                    updateState(ServiceState.Failed(conn.reason))
                }
            },
        ).also { it.connect() }

        poster = UtterancePoster(
            baseUrl = config.serverUrl,
            sessionCookie = {
                com.restrobomb.chotu.data.authCookieValue(
                    android.webkit.CookieManager.getInstance().getCookie(config.serverUrl),
                )
            },
            restaurantId = config.restaurantId,
        )

        val wakeSession = com.restrobomb.chotu.wake.OnnxWakeSession.fromAsset(this)
        wake = com.restrobomb.chotu.wake.WakeEngine(
            session = wakeSession,
            windowSamples = MODEL_RATE,
            threshold = WAKE_THRESHOLD,
            onWake = {
                flow?.onWake(System.currentTimeMillis())
                capturing = true
                captured.clear()
                quietFrames = 0
            },
        )

        flow = UtteranceFlow(
            post = { pcm -> lifecycleScope.launch(Dispatchers.IO) { applyAction(poster?.post(pcm)) } },
            isWakeReady = { wake?.ready == true },
            isSpeaking = { player?.isSpeaking == true },
        )

        startAudio()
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
        if (!changed || socket == null) return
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
        mic = com.restrobomb.chotu.audio.MicSource(
            onFrame = { frame -> onFrame(frame) },
            onError = { updateState(ServiceState.Failed(it)) },
        ).also { it.start() }
    }

    private fun onFrame(frame: FloatArray) {
        val now = System.currentTimeMillis()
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
            val preRoll = reply.feed(frame, now, chotuSpeaking = player?.isSpeaking == true) ?: return
            flow?.onReplyStart(now)
            capturing = true
            captured.clear()
            quietFrames = 0
            preRoll.forEach { f -> f.forEach { captured.add(it) } }
            android.util.Log.i(TAG, "answer started — recording the reply (no wake word needed)")
            return
        }

        frame.forEach { captured.add(it) }
        val rms = kotlin.math.sqrt(frame.sumOf { (it * it).toDouble() } / frame.size)
        quietFrames = if (rms < SILENCE_RMS) quietFrames + 1 else 0

        val tooLong = captured.size > MODEL_RATE * MAX_UTTERANCE_SEC
        if (quietFrames >= QUIET_FRAMES_TO_END || tooLong) {
            capturing = false
            flow?.onSpeechEnd(captured.toFloatArray(), System.currentTimeMillis())
            captured.clear()
        }
    }

    private fun applyAction(action: VoiceAction?) {
        android.util.Log.i(TAG, "action=${action?.action} transcript=${action?.transcript}")

        // Only screen-changing actions navigate. Everything else — adds, punches,
        // totals — is already applied by the web POS itself once it is on the right
        // screen, so yanking the view would only get in the way.
        val nav = com.restrobomb.chotu.ui.navForAction(action, config.restaurantId) ?: return
        val script = com.restrobomb.chotu.ui.stashAndNavigateScript(nav, config.restaurantId)
        com.restrobomb.chotu.ui.WebAppActivity.runScript(this, script)
    }

    private fun stopPipeline() {
        stopAudio()
        wake?.close(); wake = null
        socket?.disconnect(); socket = null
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
            ACTION_SPEAKING -> {
                val ms = intent.getIntExtra(EXTRA_SPEAKING_MS, 0)
                if (ms > 0) socket?.notifySpeaking(ms)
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
        const val CHANNEL_ID = "chotu_status"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START = "com.restrobomb.chotu.START"
        const val ACTION_STOP = "com.restrobomb.chotu.STOP"
        const val ACTION_MUTE = "com.restrobomb.chotu.MUTE"
        const val ACTION_UNMUTE = "com.restrobomb.chotu.UNMUTE"
        const val ACTION_SPEAKING = "com.restrobomb.chotu.SPEAKING"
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
        /** Conservative until measured in a real kitchen; metrics.md's 0.30 is superseded. */
        private const val WAKE_THRESHOLD = 0.7f
        private const val SILENCE_RMS = 0.01
        /** ~5 quiet frames at 1024 samples ≈ 320 ms — long enough to survive a pause mid-sentence. */
        private const val QUIET_FRAMES_TO_END = 5
        private const val MAX_UTTERANCE_SEC = 8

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
