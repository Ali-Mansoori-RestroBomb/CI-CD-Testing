package com.restrobomb.printagent.service

import android.content.Context
import android.util.Log
import com.restrobomb.printagent.R
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.security.cert.CertificateException
import java.security.cert.CertificateExpiredException
import java.security.cert.CertificateFactory
import java.security.cert.CertificateNotYetValidException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

private const val TLS_TAG = "SocketIoTls"

/**
 * Builds an [OkHttpClient] whose TLS trust is anchored only at the bundled
 * Let's Encrypt ISRG Root X1 (res/raw/isrg_root_x1.pem), validated by a custom
 * [X509TrustManager] that runs the chain check ourselves.
 *
 * Why a hand-rolled trust manager:
 *
 * 1. OkHttp 3.x (bundled by socket.io-client-java 2.1.0) does not honour
 *    `network_security_config.xml`.
 * 2. `TrustManagerFactory.getInstance(...).init(myKeyStore)` on Android 7+
 *    returns `RootTrustManager` — a platform-aware wrapper that **ignores
 *    the KeyStore** and consults the system `NetworkSecurityConfig` instead.
 *    The logcat from the affected device confirmed this: even after we
 *    injected a TrustManagerFactory-derived TM into OkHttp, the validation
 *    call chain still went `NetworkSecurityTrustManager → RootTrustManager
 *    → Platform.checkServerTrusted` and picked the device's stale,
 *    expired cross-signed Let's Encrypt path.
 * 3. Implementing [X509TrustManager] directly means Conscrypt's
 *    `Platform.checkServerTrusted` cannot match `x509tm instanceof
 *    TrustManagerImpl`, falls through to the standard
 *    `x509tm.checkServerTrusted(chain, authType)` call, and our code
 *    runs verbatim — no platform interception, no stale store.
 *
 * The validation we perform: every cert in the server-supplied chain must
 * be currently valid (not expired / not premature) AND chain-link signatures
 * must match AND the top of the chain must be signed by a trusted anchor.
 * Trust anchors are the bundled ISRG Root X1 only — sufficient because every
 * outbound HTTPS this app issues hits a Let's Encrypt-issued cert at
 * app.restrobomb.com.
 */
fun buildHardenedOkHttpClient(context: Context): OkHttpClient {
    val cf = CertificateFactory.getInstance("X.509")
    val bundledRoot = context.resources.openRawResource(R.raw.isrg_root_x1).use { stream ->
        cf.generateCertificate(stream) as X509Certificate
    }

    val trustManager = BundledRootTrustManager(arrayOf(bundledRoot))

    val sslContext = SSLContext.getInstance("TLS").apply {
        init(null, arrayOf<TrustManager>(trustManager), null)
    }

    return OkHttpClient.Builder()
        .protocols(listOf(Protocol.HTTP_1_1))
        .readTimeout(60, TimeUnit.SECONDS)
        .sslSocketFactory(sslContext.socketFactory, trustManager)
        .build()
}

private class BundledRootTrustManager(
    private val anchors: Array<X509Certificate>,
) : X509TrustManager {

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        throw CertificateException("Client authentication is not supported")
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        if (chain.isNullOrEmpty()) throw CertificateException("Empty server cert chain")

        // Diagnostic — dump every cert the device received before we decide anything.
        chain.forEachIndexed { idx, cert ->
            Log.w(
                TLS_TAG,
                "chain[$idx] subject=${cert.subjectX500Principal} " +
                    "issuer=${cert.issuerX500Principal} " +
                    "notBefore=${cert.notBefore} " +
                    "notAfter=${cert.notAfter} " +
                    "serial=${cert.serialNumber.toString(16)} " +
                    "fingerprint=${cert.encoded.let { bytes ->
                        java.security.MessageDigest.getInstance("SHA-256").digest(bytes)
                            .joinToString("") { "%02x".format(it) }
                    }}"
            )
        }

        // (1) Every cert in the chain must be currently valid.
        chain.forEachIndexed { idx, cert ->
            try {
                cert.checkValidity()
            } catch (e: CertificateExpiredException) {
                throw CertificateException("chain[$idx] expired: ${e.message}", e)
            } catch (e: CertificateNotYetValidException) {
                throw CertificateException("chain[$idx] not yet valid: ${e.message}", e)
            }
        }

        // (2) Each cert must be signed by the next one in the chain.
        for (i in 0 until chain.size - 1) {
            try {
                chain[i].verify(chain[i + 1].publicKey)
            } catch (e: Exception) {
                throw CertificateException("chain[$i] not signed by chain[${i + 1}]: ${e.message}", e)
            }
        }

        // (3) The top of the server chain must be signed by one of our trusted anchors.
        val top = chain.last()
        val matchedAnchor = anchors.firstOrNull { anchor ->
            anchor.subjectX500Principal == top.issuerX500Principal &&
                runCatching { top.verify(anchor.publicKey) }.isSuccess
        }
        if (matchedAnchor == null) {
            throw CertificateException(
                "Top of chain (issuer=${top.issuerX500Principal}) is not signed by any " +
                    "bundled trust anchor (${anchors.joinToString { it.subjectX500Principal.toString() }})"
            )
        }
        // Sanity check the anchor itself.
        try {
            matchedAnchor.checkValidity()
        } catch (e: Exception) {
            throw CertificateException("Bundled anchor expired: ${e.message}", e)
        }
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = anchors.copyOf()
}
