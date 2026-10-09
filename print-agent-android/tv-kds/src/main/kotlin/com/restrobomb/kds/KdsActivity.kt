package com.restrobomb.kds

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import com.restrobomb.kds.databinding.ActivityKdsBinding
import kotlinx.coroutines.launch

/**
 * The board. Renders the existing /kitchen route in a WebView this app controls
 * (it used to be a Trusted Web Activity, where Chrome owned the page and the app
 * could not see into it). The page feeds a watchdog: it calls RbKds.alive() every
 * 5 s from a timer, so 30 s of silence means its JavaScript has stopped and the
 * board is reloaded, then the activity restarted if that does not help. Before the
 * first ping of a load (pings start only once the bundle and React have mounted)
 * the watchdog allows 90 s instead, so a slow box is not reloaded mid-load.
 *
 * BACK opens a host panel — back to the board, unpair, install an update. It never
 * closes the app: the panel is the only route to maintenance from a wall screen,
 * and unpairing is the only way off a screen that was revoked from the dashboard
 * (every device-scoped API route is under /restaurants/:restaurantId/, an id the
 * claim response never returns).
 */
class KdsActivity : AppCompatActivity() {

    private lateinit var binding: ActivityKdsBinding
    private val store by lazy { DeviceStore(applicationContext) }
    private val handler = Handler(Looper.getMainLooper())
    private val watchdog = Watchdog()
    private var serverUrl: String? = null
    private var retryMs = 5_000L
    private var mainFrameFailed = false
    private var offline = false
    private var configLoaded = false

    private val retry = Runnable { loadBoard() }

    private var boardUrlValue: String? = null

    /** The one place the shell starts a board load (initial, retry, watchdog reload). */
    private fun loadBoard() {
        val url = boardUrlValue ?: return
        val server = serverUrl
        val current = binding.webView.url
        // The board strips #kdsToken from its URL once it has stored the token, so
        // loadUrl(<board>#kdsToken=...) from the board page is a same-document fragment
        // navigation that reloads nothing. Reload in place when healthy; load fresh
        // (cross-document, e.g. from about:blank) otherwise.
        val healthy = !offline && !mainFrameFailed && current != null && server != null && isBoardUrl(current, server)
        mainFrameFailed = false
        if (healthy) binding.webView.reload() else binding.webView.loadUrl(url)
    }

    private val tick = object : Runnable {
        override fun run() {
            // No watchdog actions while offline: a TV that boots before the network has
            // no page and no pings, and must not reload or restart in a loop.
            val action = if (offline) Watchdog.Action.NONE else watchdog.tick(SystemClock.elapsedRealtime())
            when (action) {
                Watchdog.Action.RELOAD -> loadBoard()
                Watchdog.Action.RESTART -> { recreate(); return }
                Watchdog.Action.NONE -> Unit
            }
            handler.postDelayed(this, 5_000)
        }
    }

    /** Called by the page (client kdsHealth.js) on a JS thread. */
    inner class Bridge {
        @JavascriptInterface
        fun alive(@Suppress("UNUSED_PARAMETER") state: String) {
            handler.post { watchdog.alive(SystemClock.elapsedRealtime()) }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityKdsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        configureWebView()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = showHostPanel(true)
        })
        binding.openBoardButton.setOnClickListener { showHostPanel(false) }
        binding.unpairButton.setOnClickListener {
            lifecycleScope.launch {
                store.clear()
                startActivity(
                    Intent(this@KdsActivity, PairingActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP),
                )
                finish()
            }
        }

        lifecycleScope.launch {
            val config = store.config()
            if (config == null) {
                // Unpaired underneath us (or launched directly). Back to the gate.
                startActivity(Intent(this@KdsActivity, PairingActivity::class.java))
                finish()
                return@launch
            }
            serverUrl = config.serverUrl
            checkForUpdate(config.serverUrl)
            boardUrlValue = boardUrl(config.serverUrl, config.token)
            configLoaded = true
            loadBoard()
            startTick()
        }
    }

    private fun startTick() {
        if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) return
        handler.removeCallbacks(tick)
        watchdog.start(SystemClock.elapsedRealtime())
        handler.postDelayed(tick, 5_000)
    }

    // The watchdog only runs while the activity is visible: with an update browser open
    // or the TV on another input, a background reload/recreate would be wrong.
    override fun onStart() {
        super.onStart()
        if (configLoaded) {
            startTick()
            if (offline) { handler.removeCallbacks(retry); handler.postDelayed(retry, retryMs) }
        }
    }

    override fun onStop() {
        handler.removeCallbacks(tick)
        handler.removeCallbacks(retry)
        super.onStop()
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun configureWebView() {
        with(binding.webView.settings) {
            javaScriptEnabled = true
            // The board keeps its device token and state in localStorage.
            domStorageEnabled = true
            // The board plays a sound on a new order; a WebView refuses audio
            // without a user gesture by default, which would silence it.
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            // No popups: a second WebView on a wall has no chrome and no way back.
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
            // The server reads this to show the app version on the dashboard (kdsScreenHealth.js).
            userAgentString = "$userAgentString RestroBombKDS/${BuildConfig.VERSION_NAME}"
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        binding.webView.addJavascriptInterface(Bridge(), "RbKds")
        binding.webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return true
                // true = handled = blocked: nothing off the board's origin loads here.
                return !isBoardUrl(url, serverUrl ?: return true)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                // Also fires after a failed load (and for our about:blank); only a clean
                // finish of the board counts as recovery.
                val server = serverUrl
                if (mainFrameFailed || url == null || server == null || !isBoardUrl(url, server)) return
                handler.removeCallbacks(retry)
                // Only coming back from offline re-arms the watchdog. Otherwise just alive()
                // pings move it: a reload that finishes but never pings must escalate
                // to RESTART, not loop on RELOAD.
                val wasOffline = offline
                showOffline(false)
                retryMs = 5_000L
                if (wasOffline) watchdog.start(SystemClock.elapsedRealtime())
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame != true) return
                mainFrameFailed(view)
            }

            // A 502 from nginx renders as a normal page; treat a 5xx board document as down.
            override fun onReceivedHttpError(view: WebView?, request: WebResourceRequest?, errorResponse: WebResourceResponse?) {
                if (request?.isForMainFrame != true || (errorResponse?.statusCode ?: 0) < 500) return
                mainFrameFailed(view)
            }

            // API 26+; below that the override is simply never called (minSdk is 24,
            // and the method exists on WebViewClient from API 26 so no guard is needed).
            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                // The renderer crashed or was killed for memory; this WebView is dead.
                recreate()
                return true
            }
        }
        binding.webView.requestFocus() // D-pad keys must reach the page
    }

    private fun mainFrameFailed(view: WebView?) {
        mainFrameFailed = true
        showOffline(true)
        // Replace WebView's default error page, which can print the token URL.
        view?.loadUrl("about:blank")
        handler.removeCallbacks(retry)
        // Stopped activities don't load; onStart re-posts the retry while offline.
        if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) handler.postDelayed(retry, retryMs)
        retryMs = (retryMs * 2).coerceAtMost(30_000L)
    }

    private fun showOffline(show: Boolean) {
        offline = show
        binding.offlineOverlay.visibility = if (show) View.VISIBLE else View.GONE
    }

    private fun showHostPanel(show: Boolean) {
        binding.hostPanel.visibility = if (show) View.VISIBLE else View.GONE
        // The WebView sits behind the panel; keep D-pad focus from dropping onto it.
        binding.webView.isFocusable = !show
        binding.webView.isFocusableInTouchMode = !show
        if (show) binding.openBoardButton.requestFocus() else binding.webView.requestFocus()
    }

    /**
     * Fire-and-forget. [UpdateChecker] returns null on every failure, so the worst
     * case is that the button stays hidden — an app that refuses to open the board
     * because it could not reach a version endpoint would be a far worse kitchen
     * screen than one running last week's APK.
     *
     * Checked once per launch, which for a wall-mounted TV means roughly once per
     * reboot. The button lives in the host panel the operator reaches with BACK.
     */
    private fun checkForUpdate(serverUrl: String) {
        lifecycleScope.launch {
            val info = UpdateChecker().check(serverUrl, BuildConfig.VERSION_NAME) ?: return@launch
            binding.updateButton.text = getString(R.string.update_available, info.latestVersion)
            binding.updateButton.visibility = View.VISIBLE
            binding.updateButton.setOnClickListener {
                // V1: hand the APK URL to whatever can open it and let the operator
                // install. A TV with no such handler would crash on an unguarded
                // startActivity, so the failure is caught and said out loud.
                // TODO(update-v2): FileProvider + ACTION_INSTALL_PACKAGE.
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.downloadUrl)))
                } catch (t: ActivityNotFoundException) {
                    binding.hostMessage.text = getString(R.string.update_no_handler, info.downloadUrl)
                }
            }
        }
    }

    override fun onPause() {
        binding.webView.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        binding.webView.onResume()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        binding.webView.destroy()
        super.onDestroy()
    }
}
