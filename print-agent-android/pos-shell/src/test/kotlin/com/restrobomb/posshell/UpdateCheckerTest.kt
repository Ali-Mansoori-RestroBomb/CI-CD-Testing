package com.restrobomb.posshell

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * A real socket, so the HTTP call, the status handling and the JSON parse are the
 * production ones. Same shape as HubProbeTest and tv-kds's own UpdateCheckerTest.
 */
private class VersionServer(private val status: Int, private val body: String) {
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
                    runCatching {
                        sock.getOutputStream().write(
                            buildString {
                                append("HTTP/1.1 $status X\r\n")
                                append("Content-Type: application/json\r\n")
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

class UpdateCheckerTest {

    private var server: VersionServer? = null

    @After fun tearDown() { server?.stop() }

    private fun serve(status: Int, body: String) =
        VersionServer(status, body).start().also { server = it }

    private fun check(current: String) =
        runBlocking { UpdateChecker().check(server!!.origin, current) }

    /**
     * One endpoint, four device kinds. The print agent, the TV board and this shell
     * are separate applicationIds, so reading the wrong key would offer a till the
     * print agent's APK — which Android would install ALONGSIDE, leaving the till
     * permanently out of date with an update button that appears to work.
     */
    private val allFour = """
        {"windows":{"latest":"2.0.1","url":"https://cdn.test/exe"},
         "android":{"latest":"1.4.0","url":"https://cdn.test/agent.apk"},
         "kds":{"latest":"1.1.0","url":"https://cdn.test/kds.apk"},
         "posShell":{"latest":"1.2.0","url":"https://cdn.test/pos-shell.apk"}}
    """.trimIndent()

    @Test
    fun `offers the published pos-shell build when it is newer`() {
        val fake = serve(200, allFour)

        val info = check("1.0.0")

        assertTrue(fake.awaitRequest())
        assertEquals("GET /api/v1/print-agent/version HTTP/1.1", fake.requestLine)
        assertNotNull(info)
        assertEquals("1.2.0", info!!.latestVersion)
        assertEquals("https://cdn.test/pos-shell.apk", info.downloadUrl)
    }

    @Test
    fun `reads the posShell entry, never another device's`() {
        serve(200, allFour)
        assertEquals("https://cdn.test/pos-shell.apk", check("1.0.0")!!.downloadUrl)
    }

    @Test
    fun `offers nothing when this tablet is already on the published build`() {
        serve(200, allFour)
        assertNull(check("1.2.0"))
    }

    @Test
    fun `offers nothing when this tablet is somehow ahead of the server`() {
        serve(200, allFour)
        assertNull(check("2.0.0"))
    }

    /**
     * The debug build carries a `-debug` versionNameSuffix, and the debug build is
     * what goes onto the tablets first. Telling it that it is out of date against its
     * own release would be noise on every launch.
     */
    @Test
    fun `a debug suffix compares equal to the release it was built from`() {
        serve(200, allFour)
        assertNull(check("1.2.0-debug"))
    }

    /** The default before PRINT_AGENT_POS_SHELL_VERSION / _URL are ever set. */
    @Test
    fun `an unconfigured server offers nothing`() {
        serve(200, """{"posShell":{"latest":"0.0.0","url":null}}""")
        assertNull(check("1.0.0"))
    }

    @Test
    fun `a server too old to know about this app offers nothing`() {
        serve(200, """{"windows":{"latest":"2.0.1","url":"https://cdn.test/exe"}}""")
        assertNull(check("1.0.0"))
    }

    @Test
    fun `a 500 offers nothing rather than throwing into the launch path`() {
        serve(500, """{"error":"boom"}""")
        assertNull(check("1.0.0"))
    }

    @Test
    fun `a non-json body offers nothing`() {
        serve(200, "<html>nginx</html>")
        assertNull(check("1.0.0"))
    }

    /**
     * A tablet routinely boots before the wifi, and this runs on the launch path. It
     * has to return, not throw — an exception here would take the till down over a
     * version check.
     */
    @Test
    fun `an unreachable server offers nothing instead of throwing`() {
        assertNull(runBlocking { UpdateChecker().check("http://127.0.0.1:1", "1.0.0") })
    }

    /** The operator can edit the origin on the setup screen, so it can be junk. */
    @Test
    fun `a malformed origin offers nothing instead of throwing`() {
        assertNull(runBlocking { UpdateChecker().check("not a url", "1.0.0") })
    }

    @Test
    fun `semver compares segment by segment, not as strings`() {
        val checker = UpdateChecker()
        assertTrue(checker.isNewerSemver("1.10.0", "1.9.0"))
        assertFalse(checker.isNewerSemver("1.9.0", "1.10.0"))
        assertTrue(checker.isNewerSemver("1.0.1", "1.0"))
        assertFalse(checker.isNewerSemver("1.0", "1.0.0"))
    }
}
