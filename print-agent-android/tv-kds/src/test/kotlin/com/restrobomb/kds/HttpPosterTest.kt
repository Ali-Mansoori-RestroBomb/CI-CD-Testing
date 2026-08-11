package com.restrobomb.kds

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.BufferedReader
import java.io.IOException
import java.io.InputStreamReader
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * The real HTTP layer, over a real socket.
 *
 * com.sun.net.httpserver is not on the Android unit-test classpath, so this is a
 * hand-rolled listener — the same pattern the print agent's UpdateCheckerTest
 * already uses. What matters is that HttpURLConnection, the status handling and
 * the error-stream read are the production ones, not a stub.
 */
private class FakeServer(private val status: Int, private val body: String) {
    private val serverSocket = ServerSocket(0)
    private val executor = Executors.newSingleThreadExecutor()
    private val received = CountDownLatch(1)

    @Volatile var requestLine: String? = null
    @Volatile var requestBody: String? = null

    val port: Int get() = serverSocket.localPort

    fun start() {
        executor.submit {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                client.use { sock ->
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    requestLine = reader.readLine()
                    var contentLength = 0
                    var line = reader.readLine()
                    while (line != null && line.isNotEmpty()) {
                        if (line.startsWith("Content-Length:", ignoreCase = true)) {
                            contentLength = line.substringAfter(':').trim().toInt()
                        }
                        line = reader.readLine()
                    }
                    if (contentLength > 0) {
                        val buf = CharArray(contentLength)
                        reader.read(buf, 0, contentLength)
                        requestBody = String(buf)
                    }
                    received.countDown()
                    val response = buildString {
                        append("HTTP/1.1 $status X\r\n")
                        append("Content-Type: application/json\r\n")
                        append("Content-Length: ${body.toByteArray().size}\r\n")
                        append("Connection: close\r\n\r\n")
                        append(body)
                    }
                    sock.getOutputStream().write(response.toByteArray())
                }
            }
        }
    }

    fun awaitRequest() = received.await(5, TimeUnit.SECONDS)

    fun stop() {
        runCatching { serverSocket.close() }
        executor.shutdown()
    }
}

class HttpPosterTest {

    private var server: FakeServer? = null

    @After fun tearDown() { server?.stop() }

    private fun origin() = "http://127.0.0.1:${server!!.port}"

    private fun serve(status: Int, body: String): FakeServer =
        FakeServer(status, body).also { server = it; it.start() }

    @Test
    fun `a claim posts json to the kds pairing route and returns the body`() = runBlocking {
        val fake = serve(200, """{"token":"tok-1","serverUrl":"https://app.restrobomb.com"}""")

        val result = PairingApi(HttpPoster(origin())::post)
            .claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")

        assertTrue(fake.awaitRequest())
        assertEquals("POST /api/v1/kds/pair/claim HTTP/1.1", fake.requestLine)
        assertNotNull(result)
        assertEquals("tok-1", (result as ClaimOutcome.Paired).result.token)
        // The server requires platform === 'android_tv' and 400s without it.
        assertTrue(fake.requestBody!!, fake.requestBody!!.contains("\"platform\":\"android_tv\""))
        assertTrue(fake.requestBody!!, fake.requestBody!!.contains("\"deviceId\":\"tv-1\""))
    }

    @Test
    fun `a 404 from the server reads as a rejected code, not a crash`() = runBlocking {
        // What claimKdsPairing returns for a wrong, expired or already-claimed code.
        serve(404, """{"error":"That code is not valid. Ask for a new one."}""")

        val result = PairingApi(HttpPoster(origin())::post)
            .claim(code = "BADBAD", deviceId = "tv-1", appVersion = "1.0.0")

        assertEquals(
            "a 4xx body must reach PairingApi with the server's wording intact",
            "That code is not valid. Ask for a new one.",
            (result as ClaimOutcome.Rejected).serverMessage,
        )
    }

    @Test
    fun `a 429 from the claim rate limiter is transient, not a dead code`() = runBlocking {
        // The limiter is 5/min/IP and every screen in a kitchen shares one NAT IP, so
        // pairing two TVs back to back trips it on a perfectly good code. Reporting
        // that as "start pairing again in the dashboard" sends the operator round a
        // loop whose only exit is a wait nobody told them about.
        serve(429, """{"error":"Too many requests"}""")

        try {
            PairingApi(HttpPoster(origin())::post)
                .claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            fail("a 429 must not be mistaken for a bad code")
        } catch (expected: ClaimRateLimitedException) {
            // The ViewModel waits out the limiter's window rather than hammering it.
        }
    }

    @Test
    fun `an empty 200 is not a bad code — it is the wrong address`() = runBlocking {
        serve(200, "")

        try {
            PairingApi(HttpPoster(origin())::post)
                .claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            fail("expected NotOurServerException")
        } catch (expected: NotOurServerException) {
            // Rendered as "check the address", not "no network".
        }
    }

    @Test
    fun `a 5xx throws so the screen retries instead of blaming the code`() = runBlocking {
        serve(503, """{"error":"upstream down"}""")

        try {
            PairingApi(HttpPoster(origin())::post)
                .claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            fail("a 5xx must not be mistaken for a bad code")
        } catch (expected: IOException) {
            assertTrue(expected.message!!, expected.message!!.contains("503"))
        }
    }

    @Test
    fun `an unreachable server throws — the boots-before-the-wifi case`() = runBlocking {
        try {
            // Nothing is listening on port 1.
            PairingApi(HttpPoster("http://127.0.0.1:1")::post)
                .claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
            fail("expected the connection failure to propagate so the retry loop sees it")
        } catch (expected: IOException) {
            // The ViewModel turns this into Retrying + backoff.
        }
    }
}
