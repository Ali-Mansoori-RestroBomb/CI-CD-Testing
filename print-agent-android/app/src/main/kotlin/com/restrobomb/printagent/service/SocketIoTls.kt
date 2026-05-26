package com.restrobomb.printagent.service

import android.content.Context
import android.util.Log
import com.restrobomb.printagent.R
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

private const val TAG = "SocketIoTls"

/**
 * Builds an [OkHttpClient] with an explicit [X509TrustManager] backed by a [KeyStore]
 * that contains the bundled Let's Encrypt ISRG Root X1 (res/raw/isrg_root_x1.pem)
 * AND a copy of the system trust anchors.
 *
 * Why bother:
 *
 * OkHttp 3.x (bundled by socket.io-client-java 2.1.0) does NOT respect Android's
 * `network_security_config.xml` for its own SSLContext — that platform plumbing
 * only landed in OkHttp 4.x. On real devices we saw OkHttp's path-builder pick a
 * chain through an expired DST/cross-sign intermediate that lives in the device
 * trust store, even though the server's current leaf + R13 + ISRG Root X1 path
 * is short and fully valid. By merging the bundled (guaranteed-fresh) root with
 * the system CAs into a single in-app KeyStore, the path-builder discovers the
 * short valid path to our embedded root and ignores any stale cross-sign cached
 * in the system store.
 *
 * Production-network calls outside Let's Encrypt-issued certs still validate
 * because we keep the system anchors alongside the bundled one.
 */
fun buildHardenedOkHttpClient(context: Context): OkHttpClient {
    val cf = CertificateFactory.getInstance("X.509")
    val bundledRoot = context.resources.openRawResource(R.raw.isrg_root_x1).use { stream ->
        cf.generateCertificate(stream) as X509Certificate
    }

    val keyStore = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
        load(null, null)

        // Copy system trust anchors into our merged store.
        val systemTmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        systemTmf.init(null as KeyStore?)
        val systemTm = systemTmf.trustManagers.firstOrNull { it is X509TrustManager } as? X509TrustManager
        if (systemTm != null) {
            systemTm.acceptedIssuers.forEachIndexed { index, cert ->
                runCatching { setCertificateEntry("system_$index", cert) }
            }
        } else {
            Log.w(TAG, "No system X509TrustManager available — relying on bundled root only")
        }

        // Bundled ISRG Root X1 — wins the path-build race against any stale
        // cross-sign sitting in the system store.
        setCertificateEntry("isrg_root_x1", bundledRoot)
    }

    val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
    tmf.init(keyStore)
    val trustManager = tmf.trustManagers.firstOrNull { it is X509TrustManager } as? X509TrustManager
        ?: error("Unable to construct X509TrustManager from merged key store")

    val sslContext = SSLContext.getInstance("TLS").apply {
        init(null, arrayOf<javax.net.ssl.TrustManager>(trustManager), null)
    }

    return OkHttpClient.Builder()
        .protocols(listOf(Protocol.HTTP_1_1))
        .readTimeout(60, TimeUnit.SECONDS)
        .sslSocketFactory(sslContext.socketFactory, trustManager)
        .build()
}
