package com.restrobomb.chotu.ui

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import com.restrobomb.chotu.data.Config
import com.restrobomb.chotu.service.ChotuService

/**
 * The app IS the dashboard.
 *
 * Rather than reimplementing screens natively, this hosts the existing React
 * client — so login, Fast POS, spot map, KDS and everything else are the exact
 * surfaces already in production, and there is no second login to build or keep
 * in sync. The native side only adds what a browser cannot do: background mic,
 * wake word, earpiece audio.
 */
class WebAppActivity : AppCompatActivity() {

    private lateinit var web: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val config = Config(this)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true       // the dashboard keeps auth state here
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = WebViewClient()
            webChromeClient = WebChromeClient()
            addJavascriptInterface(
                ChotuBridge(
                    onSpeaking = { ms -> ChotuService.reportSpeaking(this@WebAppActivity, ms) },
                    onSessionReady = { staffId, restaurantId ->
                        config.restaurantId = restaurantId
                        // The web app has finished signing in, so the cookie now
                        // exists and the service can lift a token from it.
                        ChotuService.start(this@WebAppActivity)
                    },
                ),
                "Chotu",
            )
        }
        // Cookies are how the native layer inherits the login — without this the
        // session would live only inside the WebView and /auth/socket-token would
        // always answer 401.
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true)

        setContentView(web)
        web.loadUrl(config.serverUrl)
    }

    override fun onResume() {
        super.onResume()
        live = this
    }

    override fun onPause() {
        if (live === this) live = null
        super.onPause()
        // Flush so a cookie set moments ago is visible to the native HTTP client.
        CookieManager.getInstance().flush()
    }

    private fun evaluate(script: String) = web.post { web.evaluateJavascript(script, null) }

    companion object {
        /**
         * The one live instance, so the service can drive the screen it is already
         * looking at. Null when the app is backgrounded — and that is correct, not a
         * bug: a voice command with no visible dashboard has no screen to navigate,
         * and the cart change it triggered is applied server-side regardless.
         */
        @Volatile private var live: WebAppActivity? = null

        fun runScript(context: android.content.Context, script: String) {
            val activity = live
            if (activity == null) {
                android.util.Log.i("ChotuWeb", "no live dashboard — skipping navigation")
                return
            }
            activity.evaluate(script)
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }
}
