package com.restrobomb.posshell

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * A real socket, so OkHttp, the status handling and the JSON parse are the production
 * ones. The same hand-rolled shape tv-kds's UpdateCheckerTest uses, for the same
 * reason: com.sun.net.httpserver is not on the Android unit-test classpath.
 */
private class FakeHub(
    private val status: Int,
    private val body: String,
    private val contentType: String = "application/json",
    private val delayMs: Long = 0,
) {
    private val serverSocket = ServerSocket(0)
    private val executor = Executors.newSingleThreadExecutor()
    private val received = CountDownLatch(1)

    @Volatile var requestLine: String? = null

    val origin: String get() = "http://127.0.0.1:${serverSocket.localPort}"

    fun start() = apply {
        executor.submit {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                client.use { sock ->
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    requestLine = reader.readLine()
                    var line = reader.readLine()
                    while (line != null && line.isNotEmpty()) line = reader.readLine()
                    received.countDown()
                    if (delayMs > 0) Thread.sleep(delayMs)
                    runCatching {
                        sock.getOutputStream().write(
                            buildString {
                                append("HTTP/1.1 $status X\r\n")
                                append("Content-Type: $contentType\r\n")
                                append("Content-Length: ${body.toByteArray().size}\r\n")
                                append("Connection: close\r\n\r\n")
                                append(body)
                            }.toByteArray(),
                        )
                    }
                }
            }
        }
    }

    fun awaitRequest() = received.await(5, TimeUnit.SECONDS)

    fun stop() {
        runCatching { serverSocket.close() }
        executor.shutdownNow()
    }
}

class HubProbeTest {

    private var hub: FakeHub? = null

    @After fun tearDown() { hub?.stop() }

    private val HEALTHY = """{"status":"ok","ok":true,"server":"restrobomb","db":"not configured"}"""

    private fun serve(
        status: Int = 200,
        body: String = HEALTHY,
        contentType: String = "application/json",
        delayMs: Long = 0,
    ) = FakeHub(status, body, contentType, delayMs).start().also { hub = it }

    private fun probe(origin: String, timeoutMs: Long = 3_000) =
        runBlocking { HubProbe(timeoutMs).isHealthy(origin) }

    /**
     * THE regression guard for this class.
     *
     * The plan said `GET <hubUrl>/health`. That path does not exist on the hub: its
     * API is mounted at /api/v1 (print-agent-desktop/src/hub/server.js), and /health
     * is extensionless, so it falls through to the SPA fallback and answers 200 with
     * index.html. A probe of that path would report "hub alive" against any web
     * server on that port, and against a hub whose API was completely broken.
     */
    @Test
    fun `probes the api path, not the bare one the SPA fallback would answer`() {
        val fake = serve()

        assertTrue(probe(fake.origin))

        assertTrue(fake.awaitRequest())
        assertEquals("GET /api/v1/health HTTP/1.1", fake.requestLine)
    }

    @Test
    fun `a trailing slash on the origin does not double up the path`() {
        val fake = serve()

        assertTrue(probe("${fake.origin}/"))

        assertEquals("GET /api/v1/health HTTP/1.1", fake.requestLine)
    }

    /**
     * The hub reports `db: "not configured"` — it serves a snapshot, not a database.
     * The cloud reports `"connected"`. Both must pass; only "disconnected" fails.
     */
    @Test
    fun `the cloud's own healthy body passes too, so one probe serves both directions`() {
        serve(body = """{"status":"ok","ok":true,"server":"restrobomb","db":"connected"}""")
        assertTrue(probe(hub!!.origin))
    }

    /**
     * A server that cannot reach its database cannot serve orders. Mirrors the rule in
     * client/src/store/connectionStore.js, so the shell and the page agree on what
     * "up" means rather than the shell returning to a cloud the page then rejects.
     */
    @Test
    fun `a disconnected database is not healthy`() {
        serve(body = """{"status":"ok","ok":true,"server":"restrobomb","db":"disconnected"}""")
        assertFalse(probe(hub!!.origin))
    }

    /**
     * A shop wifi captive portal answers 200 to everything. A bare status check would
     * call that a live hub and navigate the till onto a hotel login page.
     */
    @Test
    fun `a 200 from something that is not us is not healthy`() {
        serve(body = """{"status":"ok","server":"some-router"}""")
        assertFalse(probe(hub!!.origin))
    }

    /** The SPA fallback's own answer, in case someone puts the bare path back. */
    @Test
    fun `a 200 of html is not healthy`() {
        serve(body = "<!doctype html><title>RestroBomb</title>", contentType = "text/html")
        assertFalse(probe(hub!!.origin))
    }

    /** What the hub answers for an /api/v1 route it does not implement. */
    @Test
    fun `a 503 is not healthy`() {
        serve(status = 503, body = """{"error":"This hub does not serve GET /api/v1/health"}""")
        assertFalse(probe(hub!!.origin))
    }

    @Test
    fun `an empty body is not healthy`() {
        serve(body = "")
        assertFalse(probe(hub!!.origin))
    }

    /**
     * The case the whole class exists for. A hub that is switched off does not refuse
     * the connection — it is simply not there, and the till must find that out in
     * bounded time rather than freezing on a black screen mid-service.
     */
    @Test
    fun `a server that never answers fails inside the timeout, it does not hang`() {
        val fake = serve(delayMs = 2_000)

        val started = System.currentTimeMillis()
        val alive = probe(fake.origin, timeoutMs = 300)
        val elapsed = System.currentTimeMillis() - started

        assertFalse(alive)
        assertTrue("took ${elapsed}ms, expected the timeout to bound it", elapsed < 1_500)
    }

    @Test
    fun `an address with nothing listening is not healthy`() {
        // Port 1 is reserved and nothing binds it; the connect is refused immediately.
        assertFalse(probe("http://127.0.0.1:1"))
    }

    /** The operator can edit the server address, so an origin can be junk. */
    @Test
    fun `a malformed origin is not healthy rather than an exception`() {
        assertFalse(probe("not a url"))
        assertFalse(probe(""))
        assertFalse(probe("http://"))
    }
}
