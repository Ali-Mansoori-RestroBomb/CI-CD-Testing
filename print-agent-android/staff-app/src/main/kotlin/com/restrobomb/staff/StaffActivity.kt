package com.restrobomb.staff

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.restrobomb.staff.databinding.ActivityStaffBinding
import kotlinx.coroutines.launch

/**
 * The staff shell: one WebView on `<SERVER_URL>/staff-app`. Native pieces reach the
 * page through the `RbStaff` bridge (location with mock detection, FCM token).
 */
class StaffActivity : AppCompatActivity() {

    private lateinit var binding: ActivityStaffBinding
    private val serverUrl = BuildConfig.SERVER_URL.trimEnd('/')

    private val askPermissions =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityStaffBinding.inflate(layoutInflater)
        setContentView(binding.root)

        NotificationChannels.ensure(this)
        requestRuntimePermissions()
        configureWebView()

        binding.retryButton.setOnClickListener { load() }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (binding.webView.canGoBack()) binding.webView.goBack() else finish()
            }
        })

        // Always load: the WebView's own state is not restored, so a recreated process
        // would otherwise show a blank page.
        load()
        checkForUpdate()
    }

    private fun load() {
        binding.errorPanel.visibility = View.GONE
        binding.webView.loadUrl("$serverUrl/staff-app")
    }

    private fun requestRuntimePermissions() {
        val wanted = Permissions.wanted(Build.VERSION.SDK_INT)
        val missing = wanted.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) askPermissions.launch(missing.toTypedArray())
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        with(binding.webView.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            builtInZoomControls = false
            displayZoomControls = false
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)

        StaffBridge(applicationContext, serverUrl) {
            runOnUiThread {
                val missing = Permissions.location.filter {
                    ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
                }
                if (missing.isNotEmpty()) askPermissions.launch(missing.toTypedArray())
            }
        }.install(binding.webView) // not installed (and nothing exposed) if unsupported

        binding.webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString()
                if (UrlPolicy.allows(url, serverUrl)) return false
                openExternally(url)
                return true
            }

            /** Second guard behind shouldOverrideUrlLoading: no cross-origin main frame, however it got there. */
            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                if (url != null && !UrlPolicy.allows(url, serverUrl)) {
                    view?.stopLoading()
                    openExternally(url)
                    if (view?.canGoBack() == true) view.goBack()
                }
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) binding.errorPanel.visibility = View.VISIBLE
            }
        }

        binding.webView.webChromeClient = object : WebChromeClient() {
            /** Camera only for our own origin, and only once Android has granted CAMERA. */
            override fun onPermissionRequest(request: PermissionRequest?) {
                request ?: return
                val cameraOk = ContextCompat.checkSelfPermission(
                    this@StaffActivity, Manifest.permission.CAMERA,
                ) == PackageManager.PERMISSION_GRANTED
                val wantsOnlyVideo = request.resources.all { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }
                if (cameraOk && wantsOnlyVideo && UrlPolicy.isServerOrigin(request.origin?.toString(), serverUrl)) {
                    runOnUiThread { request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) }
                } else {
                    runOnUiThread { request.deny() }
                }
            }

            /** Location goes through the bridge (mock detection); the page's own prompt is refused. */
            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?,
            ) {
                callback?.invoke(origin, false, false)
            }
        }
    }

    private fun openExternally(url: String?) {
        val uri = try { Uri.parse(url ?: return) } catch (_: Throwable) { return }
        if (uri.scheme != "https" && uri.scheme != "http") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
        }
    }

    private fun checkForUpdate() {
        lifecycleScope.launch {
            val info = UpdateChecker.check(serverUrl, BuildConfig.VERSION_NAME) ?: return@launch
            binding.updateBanner.text = getString(R.string.update_available, info.latestVersion)
            binding.updateBanner.visibility = View.VISIBLE
            binding.updateBanner.setOnClickListener {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.downloadUrl)))
                } catch (_: ActivityNotFoundException) {
                    Toast.makeText(this@StaffActivity, getString(R.string.update_no_handler, info.downloadUrl), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onDestroy() {
        binding.webView.destroy()
        super.onDestroy()
    }
}
