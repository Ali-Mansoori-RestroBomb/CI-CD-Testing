package com.restrobomb.chotu.ui

import android.annotation.SuppressLint
import android.os.Bundle
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import android.webkit.CookieManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import com.restrobomb.chotu.data.Config
import com.restrobomb.chotu.service.ChotuService
import com.restrobomb.chotu.setup.SetupActivity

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
    private lateinit var config: Config
    /** The address the page was loaded from, so returning from Setup reloads only on a change. */
    private var loadedUrl: String? = null
    /** One automatic trip to Setup per failed address — never a loop. */
    private var setupShownFor: String? = null

    /** Registered up front: an ActivityResult launcher cannot be created after onStart. */
    private val permissionRequest =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { _ ->
            startVoiceIfAllowed()
        }

    private fun isGranted(permission: String) =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    /** Ask for whatever is still missing, then start voice. */
    private fun requestPermissionsThenStart() {
        val missing = VoicePermissions.required(Build.VERSION.SDK_INT).filterNot(::isGranted)
        if (missing.isEmpty()) startVoiceIfAllowed() else permissionRequest.launch(missing.toTypedArray())
    }

    private fun startVoiceIfAllowed() {
        if (VoicePermissions.canStart(::isGranted)) {
            ChotuService.start(this)
        } else {
            Toast.makeText(this, "Chotu needs the microphone to listen. Allow it in app settings.", Toast.LENGTH_LONG).show()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        config = Config(this)

        web = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true       // the dashboard keeps auth state here
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            webViewClient = object : WebViewClient() {
                // The server address lives in Setup, and Setup was otherwise
                // unreachable — a wrong address left a dead error page with no way
                // out. When the dashboard itself cannot load, go there instead.
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (!request.isForMainFrame) return
                    val url = config.serverUrl
                    if (setupShownFor == url) return
                    setupShownFor = url
                    android.util.Log.w("ChotuWeb", "dashboard failed to load from $url: ${error.description}")
                    openSetup()
                }
            }
            webChromeClient = WebChromeClient()
            addJavascriptInterface(
                ChotuBridge(
                    onSpeaking = { ms -> ChotuService.reportSpeaking(this@WebAppActivity, ms) },
                    onSessionReady = { staffId, restaurantId ->
                        config.restaurantId = restaurantId
                        // The web app has finished signing in, so the cookie now
                        // exists and the service can lift a token from it. Called
                        // on the WebView's JS thread; prompts need the UI thread.
                        runOnUiThread { requestPermissionsThenStart() }
                    },
                    onOpenSetup = { runOnUiThread { openSetup() } },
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
        load()
    }

    private fun load() {
        loadedUrl = config.serverUrl
        web.loadUrl(config.serverUrl)
    }

    private fun openSetup() = startActivity(Intent(this, SetupActivity::class.java))

    override fun onRestart() {
        super.onRestart()
        // Back from Setup: open the dashboard again if the address changed OR the
        // last load failed — a dropped USB link fails the page with the address
        // still correct, and leaving the error page up is a dead end.
        if (config.serverUrl != loadedUrl || setupShownFor != null) {
            setupShownFor = null
            load()
        }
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
