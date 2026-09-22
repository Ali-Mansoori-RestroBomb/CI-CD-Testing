package com.restrobomb.chotu.audio

import org.junit.Assert.assertEquals
import org.junit.Test

class OutputRouteTest {
    @Test
    fun autoUsesTheEarpieceWhenLinkedAndTheLoudspeakerWhenNot() {
        assertEquals(Route(useHeadset = true, loudspeaker = false), planRoute(VoiceOutput.AUTO, headsetLinked = true))
        assertEquals(Route(useHeadset = false, loudspeaker = true), planRoute(VoiceOutput.AUTO, headsetLinked = false))
    }

    @Test
    fun earpieceOnlyNeverBroadcasts() {
        assertEquals(Route(false, false), planRoute(VoiceOutput.EARPIECE, headsetLinked = false))
    }

    @Test
    fun speakerIgnoresAPairedHeadset() {
        assertEquals(Route(false, true), planRoute(VoiceOutput.SPEAKER, headsetLinked = true))
    }

    @Test
    fun unknownChoiceIsAuto() {
        assertEquals(VoiceOutput.AUTO, VoiceOutput.parse("blaster"))
        assertEquals(VoiceOutput.SPEAKER, VoiceOutput.parse("speaker"))
        assertEquals(VoiceOutput.AUTO, VoiceOutput.parse(null))
    }
}
