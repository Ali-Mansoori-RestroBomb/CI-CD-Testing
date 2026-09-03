package com.restrobomb.posshell

import android.annotation.SuppressLint
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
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
 * A plain [WebView] and NOT a Trusted Web Activity like tv-kds. A TWA needs HTTPS
 * plus Digital Asset Links verification against the origin it opens, so it can never
 * load `http://192.168.x.x:7180` — which is the offline hub, and the whole reason
 * this module exists.
 *
 * While the page is healthy this class does exactly two things: show it, and ask it
 * every [BRIDGE_POLL_MS] where it would jump if the internet went (see
 * [HUB_HANDOFF_BRIDGE_JS]). It stores that answer verbatim. It never composes a hub
 * address itself.
 *
 * Failover — probing the stored address natively before moving to it — is wired in
 * the next task.
 */
class PosActivity : AppCompatActivity() {

    private lateinit var binding: ActivityPosBinding
    private val store by lazy { ShellStore(applicationContext) }
    private val handler = Handler(Looper.getMainLooper())

    /** The cloud origin this till is configured for. Read once, on create. */
    private var serverUrl: String = BuildConfig.DEFAULT_SERVER_URL

    private val bridgePoll = object : Runnable {
        override fun run() {
            readBridge()
            handler.postDelayed(this, BRIDGE_POLL_MS)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityPosBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // A counter tablet that dims mid-order is a tablet someone has to wake with
        // wet hands. It is plugged in; keep it lit.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        configureWebView()

        // Back must walk the web app's own history, not close the till. Falling
        // through to finish() on the first tap would drop a half-punched order.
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

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() = with(binding.webView.settings) {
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

        // The dashboard is responsive and already sized for tablets; letting the
        // WebView apply desktop-page heuristics would zoom the till out.
        useWideViewPort = true
        loadWithOverviewMode = false
        builtInZoomControls = false
        displayZoomControls = false

        // Standard: send cached content only when the network genuinely fails,
        // which the failover path handles explicitly rather than silently.
        cacheMode = WebSettings.LOAD_DEFAULT
    }.also {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        binding.webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                // Ask immediately as well as on the timer: a till that has just been
                // switched on during an outage-free morning should learn the hub
                // address now, not in a minute.
                restartBridgePoll()
            }
        }
    }

    /**
     * Ask the page where it would jump, and remember the answer.
     *
     * The answer is a string this shell does not parse: origin, path and the
     * `#rbhandoff=` cart fragment, built by `buildHandoffUrl` in
     * client/src/services/hubSwitch.js. See ShellStore's class note for why none of
     * that is reproduced in Kotlin.
     *
     * A null answer ERASES the stored address rather than being ignored — that is
     * what the page says once the owner undesignates a hub, and a shell that kept
     * the old one would later probe a machine that is no longer the shop's.
     */
    private fun readBridge() {
        binding.webView.evaluateJavascript(HUB_HANDOFF_BRIDGE_JS) { raw ->
            val handoff = parseBridgeResult(raw)
            lifecycleScope.launch { store.saveHubHandoffUrl(handoff) }
        }
    }

    private fun restartBridgePoll() {
        handler.removeCallbacks(bridgePoll)
        handler.post(bridgePoll)
    }

    override fun onPause() {
        // A backgrounded till is not being punched into, and the poll would keep a
        // wakelock-free timer running for nothing.
        handler.removeCallbacks(bridgePoll)
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        restartBridgePoll()
    }

    override fun onDestroy() {
        handler.removeCallbacks(bridgePoll)
        super.onDestroy()
    }

    internal companion object {
        /**
         * How often to ask the page for the hub address.
         *
         * KNOWN LIMITATION, stated where someone will find it: the stored answer
         * includes the in-flight cart as it was at the last poll, so it can be up to
         * this long out of date. If a cart is punched and cleared and the WebView is
         * then relaunched during an outage, the shell hands the hub a cart that has
         * already been rung up. The in-page path (connectionStore -> switchToHub)
         * does not have this problem — it reads the cart at the instant it jumps.
         * Shortening this interval narrows the window; it does not close it.
         */
        const val BRIDGE_POLL_MS = 60_000L
    }
}
