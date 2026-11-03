package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnResultTest {
    @Test
    fun readsTheLinesToSayInOrder() {
        val r = turnResultOf(
            200,
            """{"turnId":"t1","transcript":"paneer tikka","speak":[
              {"mode":"tts","lineId":"draft_line_added","text":"Paneer Tikka","audio":"QQ=="},
              {"mode":"device","lineId":"ack_ok"}]}""",
        ) as TurnResult.Spoken
        assertEquals(listOf("draft_line_added", "ack_ok"), r.whispers.map { it.lineId })
        assertEquals("QQ==", r.whispers[0].audio)
        assertEquals("paneer tikka", r.transcript)
    }

    @Test
    fun theGuestMicStopsOnlyWhenTheServerSaysSo() {
        val closed = turnResultOf(200, """{"turnId":"t","speak":[{"mode":"device","lineId":"ack_ok"}],"guestWindowClosed":true}""")
        assertTrue((closed as TurnResult.Spoken).guestWindowClosed)
        val open = turnResultOf(200, """{"turnId":"t","speak":[{"mode":"tts","lineId":"draft_line_added","audio":"QQ=="}]}""")
        assertFalse((open as TurnResult.Spoken).guestWindowClosed)
    }

    @Test
    fun carriesTheGuestWindow() {
        val r = turnResultOf(200, """{"turnId":"t","speak":[],"guestWindow":{"table":4,"maxSec":300}}""") as TurnResult.Spoken
        assertEquals(4 to 300, r.guestWindow)
    }

    @Test
    fun aMalformedLineIsSkippedNotFatal() {
        val r = turnResultOf(200, """{"turnId":"t","speak":[{"lineId":"no_mode"},{"mode":"device","lineId":"ack_ok"}]}""") as TurnResult.Spoken
        assertEquals(listOf("ack_ok"), r.whispers.map { it.lineId })
    }

    @Test
    fun theFlagsAreToldApart() {
        assertEquals(TurnResult.DraftOff, turnResultOf(403, """{"error":"x","code":"C1_FLAG_OFF"}"""))
        assertEquals(TurnResult.VoiceOff, turnResultOf(403, """{"error":"x","code":"VOICE_SPINE_OFF"}"""))
    }

    @Test
    fun anythingElseIsAFailureTheCaptainHears() {
        assertEquals(TurnResult.Failed, turnResultOf(403, """{"error":"Forbidden"}"""))
        assertEquals(TurnResult.Failed, turnResultOf(409, """{"code":"C1_TURN_IN_FLIGHT"}"""))
        assertEquals(TurnResult.Failed, turnResultOf(500, "<html>"))
        assertEquals(TurnResult.Failed, turnResultOf(200, "not json"))
        assertEquals(TurnResult.Failed, turnResultOf(503, null))
    }
}
