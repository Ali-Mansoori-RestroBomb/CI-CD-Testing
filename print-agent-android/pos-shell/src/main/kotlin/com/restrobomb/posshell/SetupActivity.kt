package com.restrobomb.posshell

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
            binding.serverUrlInput.setText(store.serverUrl())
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
            }
        }
    }
}
