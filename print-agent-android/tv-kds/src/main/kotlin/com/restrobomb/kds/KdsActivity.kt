package com.restrobomb.kds

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.trusted.TrustedWebActivityIntentBuilder
import androidx.lifecycle.lifecycleScope
import com.google.androidbrowserhelper.trusted.TwaLauncher
import com.restrobomb.kds.databinding.ActivityKdsBinding
import kotlinx.coroutines.launch

/**
 * The board. Hosts the Trusted Web Activity that renders the existing /kitchen
 * route in Chrome, so KDS changes arrive with the normal web deploy and this APK
 * almost never needs updating.
 *
 * Behind the TWA sits a small host screen. It is what the operator sees if they
 * back out of the board — two large D-pad targets, "Back to the board" and
 * "Unpair this screen". The second is the only way off a screen that was revoked
 * from the dashboard: the board runs inside Chrome and cannot report a 401 back
 * to us, and every device-scoped API route is under /restaurants/:restaurantId/,
 * an id the claim response never returns.
 *
 * The host screen is also where an APK update surfaces (see [UpdateChecker]).
 * A launch is the only checkpoint this app gets — it has no socket, unlike the
 * print agent — and the TWA covers the screen the moment the board opens, so the
 * update button is only visible to someone who has backed out. That is a real
 * limitation, and the pilot runbook says so rather than implying the wall
 * announces its own updates.
 */
class KdsActivity : AppCompatActivity() {

    private lateinit var binding: ActivityKdsBinding
    private val store by lazy { DeviceStore(applicationContext) }
    private var launcher: TwaLauncher? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityKdsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        binding.openBoardButton.setOnClickListener { openBoard() }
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

        openBoard()
    }

    private fun openBoard() {
        lifecycleScope.launch {
            val config = store.config()
            if (config == null) {
                // Unpaired underneath us (or launched directly). Back to the gate.
                startActivity(Intent(this@KdsActivity, PairingActivity::class.java))
                finish()
                return@launch
            }

            if (CustomTabsClient.getPackageName(this@KdsActivity, null) == null) {
                // No browser on this TV supports Custom Tabs / TWA, so there is nothing
                // to launch. Say so plainly — a blank screen on a wall is unbootable to
                // anyone standing in the kitchen.
                binding.hostMessage.text = getString(R.string.host_no_browser)
                binding.openBoardButton.visibility = View.GONE
                // The D-pad needs somewhere to land, or the remote appears dead.
                binding.unpairButton.requestFocus()
                return@launch
            }

            binding.hostMessage.text = getString(R.string.host_board_running)
            binding.openBoardButton.visibility = View.VISIBLE
            binding.openBoardButton.requestFocus()

            checkForUpdate(config.serverUrl)

            val builder = TrustedWebActivityIntentBuilder(Uri.parse(boardUrl(config.serverUrl, config.token)))
                .setDefaultColorSchemeParams(
                    CustomTabColorSchemeParams.Builder()
                        .setToolbarColor(Color.parseColor(TOOLBAR_COLOR))
                        .build(),
                )
            val twaLauncher = launcher ?: TwaLauncher(this@KdsActivity).also { launcher = it }
            twaLauncher.launch(builder, null, null, null)
        }
    }

    /**
     * Fire-and-forget. [UpdateChecker] returns null on every failure, so the worst
     * case is that the button stays hidden — an app that refuses to open the board
     * because it could not reach a version endpoint would be a far worse kitchen
     * screen than one running last week's APK.
     *
     * Checked once per launch, which for a wall-mounted TV means roughly once per
     * reboot. That is the correct cadence: there is nothing to poll for on a
     * screen nobody is looking at, and the operator who backs out to this screen
     * has just arrived to do maintenance.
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

    override fun onDestroy() {
        launcher?.destroy()
        launcher = null
        super.onDestroy()
    }

    private companion object {
        /** The dashboard's primary orange. Matches the KDS's own header. */
        const val TOOLBAR_COLOR = "#ea580c"
    }
}
