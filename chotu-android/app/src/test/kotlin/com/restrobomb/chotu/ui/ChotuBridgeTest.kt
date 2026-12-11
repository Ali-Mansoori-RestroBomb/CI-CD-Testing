package com.restrobomb.chotu.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChotuBridgeTest {

    @Test
    fun navigationQuotesTheRouteRatherThanConcatenatingIt() {
        val js = navigateScript("/spotmap?table=4")
        assertTrue(js.contains("/spotmap?table=4"))
    }

    @Test
    fun aRouteContainingADoubleQuoteIsEscaped() {
        // The route is emitted inside a double-quoted JSON string, so THIS is the
        // character that could close it early and start executing.
        val js = navigateScript("/x\";alert(1);//")
        assertTrue("the closing quote must be escaped", js.contains("\\\""))
        assertFalse("…and must not appear raw", js.contains("\"/x\";alert"))
    }

    @Test
    fun aBackslashCannotEscapeTheClosingQuote() {
        val js = navigateScript("/x\\")
        assertTrue(js.contains("\\\\"))
    }

    @Test
    fun aSingleQuoteIsHarmlessInsideTheDoubleQuotedRoute() {
        // Not escaped, and does not need to be — it is plain text within "..." —
        // but the emitted script must still be one well-formed statement.
        val js = navigateScript("/x';alert(1);//")
        assertTrue(js.startsWith("window.dispatchEvent("))
        assertTrue(js.trimEnd().endsWith(");"))
    }

    @Test
    fun speakingReachesTheService() {
        var ms = 0
        ChotuBridge(onSpeaking = { ms = it }, onSessionReady = { _, _ -> }).setSpeaking(2500)
        assertEquals(2500, ms)
    }

    @Test
    fun anAbsurdSpeakingDurationIsIgnored() {
        // A bad value would mute Chotu for the rest of the shift.
        var ms = 0
        val b = ChotuBridge(onSpeaking = { ms = it }, onSessionReady = { _, _ -> })
        b.setSpeaking(0)
        b.setSpeaking(-5)
        b.setSpeaking(10 * 60_000)
        assertEquals(0, ms)
    }

    @Test
    fun sessionReadyNeedsBothIdsBeforeVoiceStarts() {
        var started = false
        val b = ChotuBridge(onSpeaking = {}, onSessionReady = { _, _ -> started = true })
        b.sessionReady("", "rid")
        b.sessionReady("staff", "")
        assertFalse(started)
        b.sessionReady("staff", "rid")
        assertTrue(started)
    }

    @Test
    fun openSetupReachesTheNativeSettings() {
        var opened = 0
        val bridge = ChotuBridge(onSpeaking = {}, onSessionReady = { _, _ -> }, onOpenSetup = { opened++ })
        bridge.openSetup()
        assertEquals(1, opened)
    }

    @Test
    fun sessionReadyNeedsBothIds() {
        val seen = mutableListOf<Pair<String, String>>()
        val bridge = ChotuBridge(onSpeaking = {}, onSessionReady = { s, r -> seen += s to r })
        bridge.sessionReady("", "r1")
        bridge.sessionReady("s1", "")
        bridge.sessionReady("s1", "r1")
        assertEquals(listOf("s1" to "r1"), seen)
    }
}
