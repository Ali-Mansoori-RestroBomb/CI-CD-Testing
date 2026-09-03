package com.restrobomb.posshell

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.View
import android.view.WindowManager
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.restrobomb.posshell.databinding.ActivityPosBinding
import kotlinx.coroutines.launch

/**
 * The till. One WebView, no URL bar, no visible browser at all.
 *
 * A plain [WebView] and NOT a Trusted Web Activity like tv-kds. A TWA needs HTTPS plus
 * Digital Asset Links verification against the origin it opens, so it can never load
 * `http://192.168.x.x:7180` — which is the offline hub, and the whole reason this
 * module exists.
 *
 * ### What it does
 *
 * **On the cloud.** Shows the dashboard, and every [BRIDGE_POLL_MS] asks the page
 * where it would jump if the internet went (see [HUB_HANDOFF_BRIDGE_JS]), storing that
 * answer verbatim. It never composes a hub address itself.
 *
 * **When the cloud page fails to load.** Probes the stored hub address NATIVELY
 * ([HubProbe]) and only swaps the WebView on an answer. This is the shell's whole
 * advantage over a browser tablet, which has to `location.assign` blind because an
 * HTTPS page may not fetch `http://` at all. If the hub does not answer, it shows a
 * retry screen and stays put — a dead end you can read beats a dead end you cannot.
 *
 * **In local mode.** A persistent banner, and a probe of the cloud every
 * [CLOUD_WATCH_MS] so the till returns home on its own when the line comes back.
 *
 * Note that the COMMON failover path is not this class at all: the page's own
 * connectionStore notices the outage first and navigates itself
 * ([UrlPolicy] lets it), which is why [onPageFinished] derives the mode from the URL
 * actually loaded rather than from what this class last asked for.
 */
class PosActivity : AppCompatActivity() {

    /** Which origin the till is on. Derived from the loaded URL, never assumed. */
    private enum class Mode { CLOUD, LOCAL, RETRY }

    private lateinit var binding: ActivityPosBinding
    private val store by lazy { ShellStore(applicationContext) }
    private val probe by lazy { HubProbe() }
    private val handler = Handler(Looper.getMainLooper())

    /** The cloud origin this till is configured for. Read on create, and after Setup. */
    private var serverUrl: String = BuildConfig.DEFAULT_SERVER_URL
    private var mode: Mode = Mode.CLOUD

    /** Guards against two overlapping failover attempts from a burst of load errors. */
    private var failoverInFlight = false

    private val bridgePoll = object : Runnable {
        override fun run() {
            readBridge()
            handler.postDelayed(this, BRIDGE_POLL_MS)
        }
    }

    private val awayFromCloudWatch = object : Runnable {
        override fun run() {
            checkWhetherToGoHome()
            handler.postDelayed(this, CLOUD_WATCH_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityPosBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // A counter tablet that dims mid-order is a tablet someone has to wake with
        // wet hands. It is plugged in; keep it lit.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        configureWebView()

        binding.retryButton.setOnClickListener { checkWhetherToGoHome(force = true) }
        binding.setupButton.setOnClickListener {
            startActivity(Intent(this, SetupActivity::class.java))
        }

        // Back must walk the web app's own history, not close the till. Falling through
        // to finish() on the first tap would drop a half-punched order.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.webView.canGoBack()) binding.webView.goBack()
                // Otherwise: nothing. There is no "out" of a till.
            }
        })

        lifecycleScope.launch {
            serverUrl = store.serverUrl()
            binding.webView.loadUrl(serverUrl)
        }
    }

    /**
     * Re-read the configured origin after a trip to Setup, and go there.
     *
     * Without this, changing the address would appear to do nothing until the app was
     * force-stopped — the classic "I changed it and it ignored me" support call.
     */
    override fun onRestart() {
        super.onRestart()
        lifecycleScope.launch {
            val latest = store.serverUrl()
            if (latest != serverUrl) {
                serverUrl = latest
                mode = Mode.CLOUD
                showRetry(false)
                binding.webView.loadUrl(serverUrl)
            }
        }
    }

    // ---- the WebView ----

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        with(binding.webView.settings) {
            javaScriptEnabled = true
            // The dashboard's whole offline layer — the outbox, the cached menu, the
            // hub address itself — is localStorage and IndexedDB. Without this the app
            // loads and then behaves as if every previous shift never happened.
            domStorageEnabled = true

            // The POS plays a tone on a new order and on a failed punch. A WebView
            // refuses audio without a user gesture by default, which would silence
            // exactly the alerts a busy counter depends on.
            mediaPlaybackRequiresUserGesture = false

            // Nothing in the dashboard reads or writes device files, and leaving these
            // on is how a hostile page reaches file:// content.
            allowFileAccess = false
            allowContentAccess = false

            // No popups. A window.open on a till would produce a second WebView with
            // no chrome and no way back.
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false

            useWideViewPort = true
            loadWithOverviewMode = false
            builtInZoomControls = false
            displayZoomControls = false

            cacheMode = WebSettings.LOAD_DEFAULT
        }

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        binding.webView.webViewClient = object : WebViewClient() {

            /**
             * The gate. [UrlPolicy] decides; nothing else navigates this WebView.
             *
             * Returning true means "handled" — i.e. blocked. This is what makes the
             * module-wide cleartext permission safe, and it also covers the page's own
             * failover: connectionStore's `location.assign` to the hub arrives here and
             * is allowed by the hub rule, so the common path needs no special case.
             */
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
                val url = request?.url?.toString()
                if (UrlPolicy.allows(url, serverUrl)) return false
                Log.w(TAG, "refused navigation to a url outside the policy")
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                // Derive the mode from where we actually ARE. The page can move itself
                // (connectionStore -> switchToHub), and a mode this class only ever set
                // for itself would then be a lie — with the banner missing on a till
                // that is genuinely in local mode.
                when {
                    UrlPolicy.isHub(url) -> enterLocalMode()
                    UrlPolicy.isCloud(url, serverUrl) -> enterCloudMode()
                    else -> Unit
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                // Subresource failures are routine on a flaky line and are not an
                // outage; only the document failing to load is.
                if (request?.isForMainFrame != true) return
                onMainFrameFailed()
            }
        }
    }

    // ---- failover ----

    /**
     * The document did not load. Decide where the till goes — after asking, never
     * before.
     */
    private fun onMainFrameFailed() {
        if (failoverInFlight) return
        failoverInFlight = true
        lifecycleScope.launch {
            try {
                val config = store.config()
                val hubOrigin = UrlPolicy.hubOrigin(config.hubHandoffUrl)
                if (hubOrigin == null) {
                    // Either no hub was ever designated, or what we stored is not
                    // something the policy will navigate to. Either way there is
                    // nowhere to go, and guessing is what this class exists to avoid.
                    showRetry(true)
                    return@launch
                }
                if (probe.isHealthy(hubOrigin)) {
                    showRetry(false)
                    // The stored string, verbatim — origin, path and cart fragment as
                    // the web app built it. onPageFinished raises the banner.
                    binding.webView.loadUrl(config.hubHandoffUrl!!)
                } else {
                    store.recordHubFailure(System.currentTimeMillis())
                    showRetry(true)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "failover attempt failed", t)
                showRetry(true)
            } finally {
                failoverInFlight = false
            }
        }
    }

    /**
     * Off the cloud, on a timer: is the line back? Is the hub up yet?
     *
     * Probes before it moves in BOTH directions — returning the till to a cloud origin
     * that is still down would just bounce it straight back to this screen, and on a
     * counter that reads as the app flickering.
     *
     * @param force from the retry button, which must also work while a scheduled tick
     *              is pending.
     */
    private fun checkWhetherToGoHome(force: Boolean = false) {
        if (mode == Mode.CLOUD && !force) return
        if (failoverInFlight && !force) return
        lifecycleScope.launch {
            try {
                if (probe.isHealthy(serverUrl)) {
                    showRetry(false)
                    binding.webView.loadUrl(serverUrl)
                    return@launch
                }
                // Still no cloud. If we are stuck on the retry screen, the hub may have
                // come up since — a counter PC often boots after the tablets do.
                if (mode == Mode.RETRY) {
                    val config = store.config()
                    val hubOrigin = UrlPolicy.hubOrigin(config.hubHandoffUrl) ?: return@launch
                    if (probe.isHealthy(hubOrigin)) {
                        showRetry(false)
                        binding.webView.loadUrl(config.hubHandoffUrl!!)
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "return-to-cloud check failed", t)
            }
        }
    }

    // ---- modes ----

    private fun enterCloudMode() {
        mode = Mode.CLOUD
        binding.localModeBanner.visibility = View.GONE
        showRetry(false)
        handler.removeCallbacks(awayFromCloudWatch)
        restartBridgePoll()
    }

    private fun enterLocalMode() {
        mode = Mode.LOCAL
        binding.localModeBanner.visibility = View.VISIBLE
        showRetry(false)

        // Stop asking for the handoff URL. On the hub origin the page's localStorage is
        // a DIFFERENT store and holds no hub address, so the bridge answers null — and
        // null erases what we stored, which is the one address we need to get back here
        // after a restart. Polling in local mode would delete our own way home.
        handler.removeCallbacks(bridgePoll)

        handler.removeCallbacks(awayFromCloudWatch)
        handler.postDelayed(awayFromCloudWatch, CLOUD_WATCH_MS)
    }

    private fun showRetry(show: Boolean) {
        binding.retryPanel.visibility = if (show) View.VISIBLE else View.GONE
        if (show) {
            mode = Mode.RETRY
            binding.localModeBanner.visibility = View.GONE
            handler.removeCallbacks(bridgePoll)
            handler.removeCallbacks(awayFromCloudWatch)
            handler.postDelayed(awayFromCloudWatch, CLOUD_WATCH_MS)
        }
    }

    // ---- the bridge ----

    /**
     * Ask the page where it would jump, and remember the answer.
     *
     * The answer is a string this shell does not parse: origin, path and the
     * `#rbhandoff=` cart fragment, built by `buildHandoffUrl` in
     * client/src/services/hubSwitch.js. See ShellStore's class note for why none of
     * that is reproduced in Kotlin.
     *
     * A null answer ERASES the stored address rather than being ignored — that is what
     * the page says once the owner undesignates a hub, and a shell that kept the old
     * one would later probe a machine that is no longer the shop's. Only ever called
     * while on the cloud origin; see [enterLocalMode] for why that matters.
     */
    private fun readBridge() {
        if (mode != Mode.CLOUD) return
        binding.webView.evaluateJavascript(HUB_HANDOFF_BRIDGE_JS) { raw ->
            val handoff = parseBridgeResult(raw)
            lifecycleScope.launch { store.saveHubHandoffUrl(handoff) }
        }
    }

    private fun restartBridgePoll() {
        handler.removeCallbacks(bridgePoll)
        handler.post(bridgePoll)
    }

    // ---- lifecycle ----

    override fun onPause() {
        handler.removeCallbacks(bridgePoll)
        handler.removeCallbacks(awayFromCloudWatch)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        when (mode) {
            Mode.CLOUD -> restartBridgePoll()
            // Coming back to a till that was left in local mode or on the retry screen:
            // check straight away rather than waiting out the interval. Someone has
            // just picked the tablet up, quite possibly because the wifi is back.
            Mode.LOCAL, Mode.RETRY -> {
                checkWhetherToGoHome()
                handler.postDelayed(awayFromCloudWatch, CLOUD_WATCH_MS)
            }
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(bridgePoll)
        handler.removeCallbacks(awayFromCloudWatch)
        super.onDestroy()
    }

    internal companion object {
        private const val TAG = "PosShell"

        /**
         * How often to ask the page for the hub address.
         *
         * KNOWN LIMITATION, stated where someone will find it: the stored answer
         * includes the in-flight cart as it was at the last poll, so it can be up to
         * this long out of date. If a cart is punched and cleared and the WebView is
         * then relaunched during an outage, the shell hands the hub a cart that has
         * already been rung up. The in-page path (connectionStore -> switchToHub) does
         * not have this problem — it reads the cart at the instant it jumps, and it is
         * the path that runs when the outage starts while the page is alive. This one
         * only runs when the page had already died. Shortening the interval narrows
         * the window; it does not close it.
         */
        const val BRIDGE_POLL_MS = 60_000L

        /** How often to check whether the line is back. Spec §11. */
        const val CLOUD_WATCH_MS = 30_000L
    }
}
