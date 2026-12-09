package com.restrobomb.chotu.audio

import com.restrobomb.chotu.service.Whisper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerTest {

    private fun player(
        played: MutableList<String>,
        assets: Set<String> = setOf("ask_item_ready", "ack_ok", "escalate_no_answer"),
    ) = Player(
        playClip = { tag -> played.add(tag) },
        hasAsset = { it in assets },
    )

    @Test
    fun aDeviceLinePlaysTheBundledClipAndCostsNothing() {
        val played = mutableListOf<String>()
        player(played).play(Whisper(mode = "device", lineId = "ask_item_ready"))
        assertEquals(listOf("asset:ask_item_ready"), played)
    }

    @Test
    fun aTtsLinePlaysTheSuppliedAudio() {
        val played = mutableListOf<String>()
        player(played).play(Whisper(mode = "tts", lineId = "delay_notice", audio = "BASE64"))
        assertEquals(listOf("audio:delay_notice"), played)
    }

    @Test
    fun linesNeverOverlapAndKeepTheirOrder() {
        // One mouth. Two lines at once in an earpiece is unintelligible.
        val played = mutableListOf<String>()
        val p = player(played)
        p.play(Whisper("device", "ask_item_ready"))
        p.play(Whisper("device", "ack_ok"))
        assertEquals(listOf("asset:ask_item_ready", "asset:ack_ok"), played)
    }

    @Test
    fun aMissingBundledClipIsReportedNotSilentlySwallowed() {
        val played = mutableListOf<String>()
        val p = player(played, assets = emptySet())
        val ok = p.play(Whisper("device", "ask_item_ready"))
        assertFalse("caller must be able to tell nothing was spoken", ok)
        assertTrue(played.isEmpty())
    }

    @Test
    fun aTtsLineWithNoAudioDoesNotPretendToSpeak() {
        val played = mutableListOf<String>()
        val ok = player(played).play(Whisper("tts", "delay_notice", audio = null))
        assertFalse(ok)
        assertTrue(played.isEmpty())
    }

    @Test
    fun anUnknownModeIsRejected() {
        val played = mutableListOf<String>()
        assertFalse(player(played).play(Whisper("telepathy", "ask_item_ready")))
    }

    @Test
    fun speakingIsFlaggedWhileAudioIsOutSoTheMicCanBeSuppressed() {
        // Own-echo guard: WakeGate.shouldSend must see ttsPlaying while Chotu talks,
        // or the mic hears Chotu and acts on his own words.
        val played = mutableListOf<String>()
        var duringPlayback = false
        val p = Player(
            playClip = { tag -> played.add(tag) },
            hasAsset = { true },
            onSpeakingChanged = { speaking -> if (speaking) duringPlayback = true },
        )
        p.play(Whisper("device", "ack_ok"))
        assertTrue(duringPlayback)
        assertFalse("must clear once the line finishes", p.isSpeaking)
    }

    // ── #267 barge-in ─────────────────────────────────────────────────────────

    @Test
    fun aBargeInStopsTheLineAndDropsEverythingQueuedBehindIt() {
        val played = mutableListOf<String>()
        var stops = 0
        lateinit var p: Player
        p = Player(
            playClip = { tag ->
                played.add(tag)
                if (tag == "asset:ask_item_ready") {
                    // While this line plays, two more arrive, then the captain cuts in.
                    p.play(Whisper("device", "ack_ok"))
                    p.play(Whisper("device", "escalate_no_answer"))
                    assertTrue(p.interrupt())
                }
            },
            hasAsset = { true },
            stopClip = { stops++ },
        )
        p.play(Whisper("device", "ask_item_ready"))
        assertEquals(listOf("asset:ask_item_ready"), played)
        assertEquals(1, stops)
        assertFalse(p.isSpeaking)
    }

    @Test
    fun interruptingSilenceIsANoOp() {
        var stops = 0
        val p = Player(playClip = {}, hasAsset = { true }, stopClip = { stops++ })
        assertFalse(p.interrupt())
        assertEquals(0, stops)
    }

    @Test
    fun chotuSpeaksAgainAfterABargeIn() {
        val played = mutableListOf<String>()
        lateinit var p: Player
        p = Player(
            playClip = { tag -> played.add(tag); if (tag == "asset:ask_item_ready") p.interrupt() },
            hasAsset = { true },
        )
        p.play(Whisper("device", "ask_item_ready"))
        p.play(Whisper("device", "ack_ok"))
        assertEquals(listOf("asset:ask_item_ready", "asset:ack_ok"), played)
    }
}
