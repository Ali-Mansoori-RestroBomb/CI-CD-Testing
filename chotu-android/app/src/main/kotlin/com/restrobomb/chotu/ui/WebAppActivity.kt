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
            webChromeClient = object : WebChromeClient() {
    override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
        runOnUiThread {
            val audioGranted = androidx.core.content.ContextCompat.checkSelfPermission(
                this@WebAppActivity,
                android.Manifest.permission.RECORD_AUDIO
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED

            if (
                audioGranted &&
                request.resources.contains(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)
            ) {
                request.grant(
                    arrayOf(android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                )
            } else {
                request.deny()
            }
        }
    }
}
            addJavascriptInterface(
                ChotuBridge(
                    onSpeaking = { ms -> ChotuService.reportSpeaking(this@WebAppActivity, ms) },
                    onSessionReady = { staffId, restaurantId ->
                        runOnUiThread { checkIn(staffId, restaurantId, "") }
                    },
                    onOpenSetup = { runOnUiThread { openSetup() } },
                    onPersonReady = { staffId, restaurantId, name ->
                        runOnUiThread { checkIn(staffId, restaurantId, name) }
                    },
                    onCheckInAnother = { runOnUiThread { checkInAnother() } },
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

    /**
     * The dashboard finished signing someone in. They check in on this phone with
     * the login they just made — the cookie now in the WebView — and voice starts
     * (or, if it is running, just adds them). Called on the UI thread: permission
     * prompts need it.
     */
    private fun checkIn(staffId: String, restaurantId: String, name: String) {
        config.restaurantId = restaurantId
        config.webPersonId = staffId
        val cookie = com.restrobomb.chotu.data.authCookieValue(CookieManager.getInstance().getCookie(config.serverUrl))
        if (cookie != null) {
            com.restrobomb.chotu.data.PeopleStore(this)
                .checkIn(com.restrobomb.chotu.data.Person(staffId, restaurantId, name, cookie))
        }
        requestPermissionsThenStart()
        ChotuService.rosterChanged(this)
    }

    /**
     * Show the login page for the next person WITHOUT logging the current one out:
     * only the WebView's copy of the cookie is dropped, so their server session —
     * and the copy Chotu keeps for them — stays valid.
     */
    private fun checkInAnother() {
        val cm = CookieManager.getInstance()
        cm.setCookie(config.serverUrl, "${com.restrobomb.chotu.data.AUTH_COOKIE}=; Max-Age=0; Path=/")
        cm.flush()
        config.webPersonId = ""
        web.loadUrl("${config.serverUrl}/login")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == ACTION_CHECK_IN) checkInAnother()
    }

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
        /** Setup's "Check in another person" lands here. */
        const val ACTION_CHECK_IN = "com.restrobomb.chotu.CHECK_IN"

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
