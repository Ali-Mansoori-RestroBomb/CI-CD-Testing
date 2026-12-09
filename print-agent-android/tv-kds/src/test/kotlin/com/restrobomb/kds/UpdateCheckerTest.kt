package com.restrobomb.kds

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
 * A real socket, so HttpURLConnection, the status handling and the JSON parse are
 * the production ones. com.sun.net.httpserver is not on the Android unit-test
 * classpath, which is why this is hand-rolled — the same shape HttpPosterTest and
 * the print agent's own UpdateCheckerTest use.
 */
private class VersionServer(private val status: Int, private val body: String) {
    private val serverSocket = ServerSocket(0)
    private val executor = Executors.newSingleThreadExecutor()
    private val received = CountDownLatch(1)

    @Volatile var requestLine: String? = null

    val port: Int get() = serverSocket.localPort

    fun start() {
        executor.submit {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                client.use { sock ->
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    requestLine = reader.readLine()
                    var line = reader.readLine()
                    while (line != null && line.isNotEmpty()) line = reader.readLine()
                    received.countDown()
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

    fun awaitRequest() = received.await(5, TimeUnit.SECONDS)

    fun stop() {
        runCatching { serverSocket.close() }
        executor.shutdown()
    }
}

class UpdateCheckerTest {

    private var server: VersionServer? = null

    @After fun tearDown() { server?.stop() }

    private fun origin() = "http://127.0.0.1:${server!!.port}"

    private fun serve(status: Int, body: String): VersionServer =
        VersionServer(status, body).also { server = it; it.start() }

    private fun check(current: String) =
        runBlocking { UpdateChecker().check(origin(), current) }

    private val bothAgentsAndKds = """
        {"windows":{"latest":"2.0.1","url":"https://cdn.test/exe"},
         "android":{"latest":"1.4.0","url":"https://cdn.test/agent.apk"},
         "kds":{"latest":"1.1.0","url":"https://cdn.test/kds.apk"}}
    """.trimIndent()

    @Test
    fun `offers the published kds build when it is newer`() {
        val fake = serve(200, bothAgentsAndKds)

        val info = check("1.0.0")

        assertTrue(fake.awaitRequest())
        assertEquals("GET /api/v1/print-agent/version HTTP/1.1", fake.requestLine)
        assertNotNull(info)
        assertEquals("1.1.0", info!!.latestVersion)
        assertEquals("https://cdn.test/kds.apk", info.downloadUrl)
    }

    /**
     * One endpoint, three device kinds. Reading the wrong key would offer this TV
     * the print agent's APK — a different applicationId, so Android would install
     * it alongside and the board would never update.
     */
    @Test
    fun `reads the kds entry, never the print agent's`() {
        serve(200, bothAgentsAndKds)

        val info = check("1.0.0")

        assertEquals("https://cdn.test/kds.apk", info!!.downloadUrl)
    }

    @Test
    fun `offers nothing when this TV is already on the published build`() {
        serve(200, bothAgentsAndKds)

        assertNull(check("1.1.0"))
    }

    @Test
    fun `offers nothing when this TV is somehow ahead of the server`() {
        serve(200, bothAgentsAndKds)

        assertNull(check("2.0.0"))
    }

    /**
     * The debug build carries a `-debug` versionNameSuffix. Telling a developer's
     * sideloaded debug build that it is out of date against its own release would
     * be noise on every launch.
     */
    @Test
    fun `a debug suffix compares equal to the release it was built from`() {
        serve(200, bothAgentsAndKds)

        assertNull(check("1.1.0-debug"))
    }

    /**
     * The default when PRINT_AGENT_KDS_VERSION / _URL are unset, which is how
     * every environment starts. A null url must read as "no update channel yet",
     * not as an update to a URL of the literal string "null".
     */
    @Test
    fun `an unconfigured server offers nothing`() {
        serve(200, """{"kds":{"latest":"0.0.0","url":null}}""")

        assertNull(check("1.0.0"))
    }

    @Test
    fun `a server too old to know about the kds key offers nothing`() {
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
     * A TV routinely boots before the wifi, and this runs on the launch path. It
     * has to return, not throw — an exception here would take the board down over
     * a version check.
     */
    @Test
    fun `an unreachable server offers nothing instead of throwing`() {
        assertNull(runBlocking { UpdateChecker().check("http://127.0.0.1:1", "1.0.0") })
    }

    /** The operator can edit the origin on the pairing screen, so it can be junk. */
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
