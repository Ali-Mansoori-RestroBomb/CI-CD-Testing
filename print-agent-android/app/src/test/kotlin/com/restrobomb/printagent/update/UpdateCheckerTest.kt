package com.restrobomb.printagent.update

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.util.concurrent.Executors

// ---------------------------------------------------------------------------
// Minimal in-process fake HTTP server (same pattern as PairingApiTest).
// com.sun.net.httpserver is NOT available on the Android unit-test classpath.
// ---------------------------------------------------------------------------

private class VersionFakeServer(private val responseBody: String, private val statusCode: Int = 200) {
    private val serverSocket = ServerSocket(0)
    private val executor = Executors.newSingleThreadExecutor()

    val port: Int get() = serverSocket.localPort

    fun start() {
        executor.submit {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                client.use { sock ->
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    // Drain request headers (we don't need the body for GET)
                    var line = reader.readLine()
                    while (line != null && line.isNotEmpty()) {
                        line = reader.readLine()
                    }
                    val statusText = if (statusCode == 200) "OK" else "Internal Server Error"
                    val response = buildString {
                        append("HTTP/1.1 $statusCode $statusText\r\n")
                        append("Content-Type: application/json\r\n")
                        append("Content-Length: ${responseBody.toByteArray().size}\r\n")
                        append("Connection: close\r\n")
                        append("\r\n")
                        append(responseBody)
                    }
                    sock.getOutputStream().write(response.toByteArray())
                }
            }
        }
    }

    fun stop() {
        runCatching { serverSocket.close() }
        executor.shutdown()
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

class UpdateCheckerTest {

    private val checker = UpdateChecker()

    // ---- isNewerSemver — pure unit tests (no I/O) -------------------------

    @Test fun newerMinor_returnsTrue() {
        assertTrue(checker.isNewerSemver("1.2.0", "1.0.0"))
    }

    @Test fun newerMajor_returnsTrue() {
        assertTrue(checker.isNewerSemver("2.0.0", "1.99.99"))
    }

    @Test fun newerPatch_returnsTrue() {
        assertTrue(checker.isNewerSemver("1.0.1", "1.0.0"))
    }

    @Test fun equalVersions_returnsFalse() {
        assertFalse(checker.isNewerSemver("1.0.0", "1.0.0"))
    }

    @Test fun olderVersion_returnsFalse() {
        assertFalse(checker.isNewerSemver("0.9.0", "1.0.0"))
    }

    @Test fun shorterLatest_sameSegments_returnsFalse() {
        // "1.0" vs "1.0.0" — missing segment treated as 0, equal → false
        assertFalse(checker.isNewerSemver("1.0", "1.0.0"))
    }

    @Test fun shorterCurrent_laterPatch_returnsTrue() {
        // "1.0.1" vs "1.0" — 1.0.1 > 1.0.0 → true
        assertTrue(checker.isNewerSemver("1.0.1", "1.0"))
    }

    @Test fun nonNumericSuffix_treatedAsZero_equalVersions_returnsFalse() {
        // "1.0.0-beta" split by '.': ["1", "0", "0-beta"] — "0-beta".toIntOrNull() == null → treated as 0
        // so effectively 1.0.0 vs 1.0.0 → false
        assertFalse(checker.isNewerSemver("1.0.0-beta", "1.0.0"))
    }

    // ---- check() — network tests using VersionFakeServer ------------------

    private lateinit var fakeServer: VersionFakeServer

    private fun serverUrl() = "http://127.0.0.1:${fakeServer.port}"

    @After fun tearDown() {
        if (::fakeServer.isInitialized) fakeServer.stop()
    }

    @Test fun check_newerVersion_returnsUpdateInfo() = runBlocking {
        fakeServer = VersionFakeServer(
            """{"android":{"latest":"2.0.0","url":"https://example.com/app-release-2.0.0.apk"},"windows":{}}"""
        )
        fakeServer.start()

        val result = checker.check(serverUrl(), "1.0.0")

        assertNotNull(result)
        assertEquals("2.0.0", result!!.latestVersion)
        assertEquals("https://example.com/app-release-2.0.0.apk", result.downloadUrl)
    }

    @Test fun check_sameVersion_returnsNull() = runBlocking {
        fakeServer = VersionFakeServer(
            """{"android":{"latest":"1.0.0","url":"https://example.com/app-release-1.0.0.apk"}}"""
        )
        fakeServer.start()

        val result = checker.check(serverUrl(), "1.0.0")

        assertNull(result)
    }

    @Test fun check_malformedJson_returnsNull() = runBlocking {
        fakeServer = VersionFakeServer("this is not json at all!!!")
        fakeServer.start()

        val result = checker.check(serverUrl(), "1.0.0")

        assertNull(result)
    }

    @Test fun check_missingAndroidKey_returnsNull() = runBlocking {
        fakeServer = VersionFakeServer("""{"windows":{"latest":"2.0.0","url":"https://example.com/x.exe"}}""")
        fakeServer.start()

        val result = checker.check(serverUrl(), "1.0.0")

        assertNull(result)
    }

    @Test fun check_serverError_returnsNull() = runBlocking {
        fakeServer = VersionFakeServer("""{"error":"not found"}""", statusCode = 500)
        fakeServer.start()

        val result = checker.check(serverUrl(), "1.0.0")

        assertNull(result)
    }

    @Test fun check_networkUnavailable_returnsNull() = runBlocking {
        // Point at a port where nothing is listening — connection refused → null
        val result = checker.check("http://127.0.0.1:1", "1.0.0")
        assertNull(result)
    }
}
