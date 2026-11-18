package com.restrobomb.chotu.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class UtteranceFlowTest {

    private fun flow(
        posts: MutableList<FloatArray>,
        armedMs: Long = 8_000,
        wakeReady: Boolean = true,
    ) = UtteranceFlow(
        post = { posts.add(it) },
        armedMs = armedMs,
        isWakeReady = { wakeReady },
        isSpeaking = { false },
    )

    @Test
    fun aWakeThenSpeechPostsExactlyOnce() {
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 1200)
        assertEquals(1, posts.size)
    }

    @Test
    fun aHeadsetPressNobodySpokeAfterAddressesNothingLater() {
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts)
        f.onWake(nowMs = 0)
        f.disarm()
        f.onSpeechEnd(FloatArray(16000), nowMs = 1200)
        assertEquals(0, posts.size)
    }

    @Test
    fun aCaptureDroppedForChotuSpeakingUsesUpItsArming() {
        val posts = mutableListOf<FloatArray>()
        val guest = mutableListOf<FloatArray>()
        var speaking = true
        val f = UtteranceFlow(
            post = { posts.add(it) },
            isWakeReady = { true },
            isSpeaking = { speaking },
            postGuest = { guest.add(it) },
            isGuestWindowOpen = { true },
        )
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 1000) // Dropped: Chotu was talking.
        speaking = false
        f.onSpeechEnd(FloatArray(16000), nowMs = 3000) // A guest, not an order.
        assertEquals(0, posts.size)
        assertEquals(1, guest.size)
    }

    @Test
    fun speechWithNoPrecedingWakeIsDropped() {
        // Ambient conversation must never reach the server. That is both the cost
        // leak and the false-command risk — a passing customer must not punch an order.
        val posts = mutableListOf<FloatArray>()
        flow(posts).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
    }

    @Test
    fun theArmingExpires() {
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts, armedMs = 5_000)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 9_000)
        assertTrue(posts.isEmpty())
    }

    @Test
    fun oneWakeAuthorisesOneUtteranceOnly() {
        // Otherwise a single "Suno Chotu" would leave the mic open to everything
        // said afterwards, which is exactly the 22s-window leak S0 set out to fix.
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 500)
        f.onSpeechEnd(FloatArray(16000), nowMs = 900)
        assertEquals(1, posts.size)
    }

    @Test
    fun withNoWakeModelEverythingIsSentAsBefore() {
        // Total fallback, matching WakeGate.shouldSend: an unarmed build behaves
        // exactly as it did before the wake word existed.
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts, wakeReady = false)
        f.onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertEquals(1, posts.size)
    }

    @Test
    fun nothingIsSentWhileChotuHimselfIsTalking() {
        val posts = mutableListOf<FloatArray>()
        val f = UtteranceFlow(
            post = { posts.add(it) },
            armedMs = 8_000,
            isWakeReady = { true },
            isSpeaking = { true },
        )
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 100)
        assertTrue("own-echo guard", posts.isEmpty())
    }

    @Test
    fun anEmptyUtteranceIsNotWorthARoundTrip() {
        val posts = mutableListOf<FloatArray>()
        val f = flow(posts)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(0), nowMs = 100)
        assertTrue(posts.isEmpty())
    }

    private fun guestFlow(
        posts: MutableList<FloatArray>,
        guestPosts: MutableList<FloatArray>,
        wakeReady: Boolean = true,
        windowOpen: Boolean = true,
        speaking: Boolean = false,
    ) = UtteranceFlow(
        post = { posts.add(it) },
        isWakeReady = { wakeReady },
        isSpeaking = { speaking },
        postGuest = { guestPosts.add(it) },
        isGuestWindowOpen = { windowOpen },
    )

    @Test
    fun f6_unaddressedSpeechInsideTheWindowGoesToTheGuestRoute() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertEquals(1, guest.size)
    }

    @Test
    fun f6_wakeWordSpeechInsideTheWindowStillGoesToTheNormalPath() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        val f = guestFlow(posts, guest)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 1200)
        assertEquals(1, posts.size)
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_outsideTheWindowUnaddressedSpeechIsStillDropped() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, windowOpen = false).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_wakeEngineNotReadyKeepsTheExistingFallback() {
        // Not ready → everything to the normal path, as before; never the guest route.
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, wakeReady = false).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertEquals(1, posts.size)
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_nothingIsSentWhileChotuIsSpeaking() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest, speaking = true).onSpeechEnd(FloatArray(16000), nowMs = 500)
        assertTrue(posts.isEmpty())
        assertTrue(guest.isEmpty())
    }

    @Test
    fun f6_emptyAudioGoesNowhere() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest).onSpeechEnd(FloatArray(0), nowMs = 500)
        assertTrue(guest.isEmpty())
        assertTrue(posts.isEmpty())
    }

    @Test
    fun f6_aCaptureThatHeardChotuSpeakIsDroppedNotReSent() {
        // Chotu's own whisper bleeding into the guest capture must not re-trigger it.
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        guestFlow(posts, guest).onSpeechEnd(FloatArray(16000), nowMs = 500, heardChotu = true)
        assertTrue(guest.isEmpty())
        assertTrue(posts.isEmpty())
    }

    @Test
    fun f6_heardChotuButArmedStillPostsNormally() {
        val posts = mutableListOf<FloatArray>(); val guest = mutableListOf<FloatArray>()
        val f = guestFlow(posts, guest)
        f.onWake(nowMs = 0)
        f.onSpeechEnd(FloatArray(16000), nowMs = 500, heardChotu = true)
        assertEquals(1, posts.size)
        assertTrue(guest.isEmpty())
    }
}

class UtterancePosterAuthTest {
    @org.junit.Test
    fun postsTheDashboardLoginCookieNotABearerToken() {
        org.junit.Assert.assertEquals("rb_auth=abc.def", sessionCookieHeader("abc.def"))
    }

    @org.junit.Test
    fun signedOutDropsTheTurnWithoutANetworkCall() {
        val poster = UtterancePoster(
            baseUrl = "http://127.0.0.1:1",
            sessionCookie = { null },
            restaurantId = "r1",
        )

        val result = poster.postTurn(
            pcm = FloatArray(160),
            deviceId = "test-device",
        )

        org.junit.Assert.assertEquals(TurnResult.Failed, result)
    }
}
