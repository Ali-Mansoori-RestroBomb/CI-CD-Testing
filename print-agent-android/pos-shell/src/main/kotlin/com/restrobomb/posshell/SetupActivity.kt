package com.restrobomb.posshell

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import com.restrobomb.posshell.databinding.ActivitySetupBinding
import kotlinx.coroutines.launch

/**
 * Where the server address is changed. Nothing else.
 *
 * An outlet on the default origin never opens this screen — the shipped
 * BuildConfig.DEFAULT_SERVER_URL is already right for them. It exists for staging
 * and self-hosted outlets, and as the one route out of "this tablet was set to the
 * wrong address" without clearing app data.
 *
 * It is reachable from the retry screen in [PosActivity], which is exactly where
 * someone whose address is wrong ends up.
 */
class SetupActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySetupBinding
    private val store by lazy { ShellStore(applicationContext) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySetupBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.versionLabel.text = getString(R.string.setup_version, BuildConfig.VERSION_NAME)

        lifecycleScope.launch {
            val current = store.serverUrl()
            binding.serverUrlInput.setText(current)
            checkForUpdate(current)
        }

        binding.saveButton.setOnClickListener {
            val typed = binding.serverUrlInput.text?.toString().orEmpty()
            lifecycleScope.launch {
                store.saveServerUrl(typed)
                // Moving the till to a different origin invalidates what it learned
                // about a hub: the hub roster and the handoff path both belong to the
                // origin that produced them. Keeping the old address would leave this
                // tablet ready to jump to another deployment's LAN machine.
                store.saveHubHandoffUrl(null)
                store.clearHubFailure()

                val saved = store.serverUrl()
                binding.serverUrlInput.setText(saved)
                binding.setupMessage.text = getString(R.string.setup_saved, saved)
                binding.setupMessage.visibility = View.VISIBLE
                checkForUpdate(saved)
            }
        }
    }

    /**
     * Fire-and-forget. [UpdateChecker] returns null on every failure, so the worst case
     * is that the button stays hidden — a setup screen that refused to open because it
     * could not reach a version endpoint would be a far worse thing to hand someone
     * standing at a counter with a broken till.
     *
     * Checked here and nowhere else. This is the only screen an operator opens on
     * purpose; offering an APK install over a live till, or on the outage screen, would
     * interrupt service at the worst possible moment. That is a real limitation and the
     * runbook should say so rather than implying the fleet announces its own updates.
     */
    private fun checkForUpdate(serverUrl: String) {
        lifecycleScope.launch {
            val info = UpdateChecker().check(serverUrl, BuildConfig.VERSION_NAME) ?: return@launch
            binding.updateButton.text = getString(R.string.update_available, info.latestVersion)
            binding.updateButton.visibility = View.VISIBLE
            binding.updateButton.setOnClickListener {
                // V1: hand the APK URL to whatever can open it and let the operator
                // install. A tablet with no such handler would crash on an unguarded
                // startActivity, so the failure is caught and said out loud.
                // TODO(update-v2): FileProvider + ACTION_INSTALL_PACKAGE.
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.downloadUrl)))
                } catch (_: ActivityNotFoundException) {
                    binding.setupMessage.text =
                        getString(R.string.update_no_handler, info.downloadUrl)
                    binding.setupMessage.visibility = View.VISIBLE
                }
            }
        }
    }
}
