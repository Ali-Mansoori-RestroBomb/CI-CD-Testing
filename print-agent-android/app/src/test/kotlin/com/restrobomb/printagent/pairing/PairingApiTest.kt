package com.restrobomb.printagent.pairing

import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.ServerSocket
import java.util.concurrent.Executors

/**
 * Fake HTTP/1.1 server backed by a plain ServerSocket — no com.sun.net.httpserver
 * (that module is not on the Android unit-test compile classpath).
 */
private class FakeHttpServer {
    private val serverSocket = ServerSocket(0)
    private val executor = Executors.newSingleThreadExecutor()
    var lastBody: String? = null

    val port: Int get() = serverSocket.localPort

    fun start() {
        executor.submit {
            while (!serverSocket.isClosed) {
                val client = runCatching { serverSocket.accept() }.getOrNull() ?: break
                client.use { sock ->
                    val reader = BufferedReader(InputStreamReader(sock.getInputStream()))
                    // Read request line + headers
                    val lines = mutableListOf<String>()
                    var contentLength = 0
                    var line = reader.readLine()
                    while (line != null && line.isNotEmpty()) {
                        if (line.lowercase().startsWith("content-length:")) {
                            contentLength = line.substringAfter(":").trim().toIntOrNull() ?: 0
                        }
                        lines.add(line)
                        line = reader.readLine()
                    }
                    // Read body
                    val bodyChars = CharArray(contentLength)
                    if (contentLength > 0) reader.read(bodyChars, 0, contentLength)
                    lastBody = String(bodyChars)

                    val responseBody = if (lastBody!!.contains("GOOD01")) {
                        """{"token":"tok-issued","serverUrl":"http://srv"}"""
                    } else {
                        """{"error":"invalid_or_expired"}"""
                    }
                    val statusCode = if (lastBody!!.contains("GOOD01")) 200 else 404
                    val statusText = if (statusCode == 200) "OK" else "Not Found"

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

class PairingApiTest {
    private lateinit var server: FakeHttpServer

    @Before fun setUp() {
        server = FakeHttpServer()
        server.start()
    }

    @After fun tearDown() { server.stop() }

    private fun baseUrl() = "http://127.0.0.1:${server.port}"

    @Test fun claimReturnsTokenOn200() = runBlocking {
        val result = PairingApi().claim(baseUrl(), "GOOD-01", "agent-1", "1.0.0")
        assertTrue(result is ClaimResult.Ok)
        assertEquals("tok-issued", (result as ClaimResult.Ok).token)
        assertTrue(server.lastBody!!.contains("\"code\":\"GOOD01\""))
        assertTrue(server.lastBody!!.contains("\"platform\":\"android\""))
    }

    @Test fun claimReturns404OnInvalidCode() = runBlocking {
        val result = PairingApi().claim(baseUrl(), "BAD01", "agent-1", "1.0.0")
        assertTrue(result is ClaimResult.Error)
        assertEquals(404, (result as ClaimResult.Error).statusCode)
    }
}
