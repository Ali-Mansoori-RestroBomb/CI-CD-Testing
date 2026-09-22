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
}

class UtterancePosterAuthTest {
    @org.junit.Test
    fun postsTheDashboardLoginCookieNotABearerToken() {
        org.junit.Assert.assertEquals("rb_auth=abc.def", sessionCookieHeader("abc.def"))
    }

    @org.junit.Test
    fun signedOutDropsTheUtteranceWithoutANetworkCall() {
        val poster = UtterancePoster(baseUrl = "http://127.0.0.1:1", sessionCookie = { null }, restaurantId = "r1")
        org.junit.Assert.assertNull(poster.post(FloatArray(160)))
    }
}
