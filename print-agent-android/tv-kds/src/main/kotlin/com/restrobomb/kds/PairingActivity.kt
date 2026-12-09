package com.restrobomb.kds

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.WindowManager
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.restrobomb.kds.databinding.ActivityPairingBinding
import kotlinx.coroutines.launch

/**
 * The launcher activity, and the app's only gate.
 *
 * Paired -> straight to [KdsActivity], no input. Not paired -> the code entry.
 * Every launch, every reboot and every unpair funnels through here, so there is
 * exactly one place that decides which of the two screens a TV shows.
 */
class PairingActivity : AppCompatActivity() {

    private lateinit var binding: ActivityPairingBinding

    private val viewModel: PairingViewModel by viewModels {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T =
                PairingViewModel(DeviceStore(applicationContext)) as T
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityPairingBinding.inflate(layoutInflater)
        setContentView(binding.root)
        // A kitchen screen must never sleep, including while someone is still
        // typing the code with a remote.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        binding.pairButton.setOnClickListener {
            viewModel.setServerUrl(binding.serverUrlInput.text.toString())
            viewModel.submit(binding.codeInput.text.toString())
        }
        binding.cancelButton.setOnClickListener { viewModel.cancelClaim() }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.state.collect(::render)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        // Re-read the store on every entry: coming back from KdsActivity after an
        // unpair must land on the entry field, not on a stale Paired state.
        viewModel.start()
    }

    private fun render(state: PairingViewModel.State) = with(binding) {
        val entering = state is PairingViewModel.State.NeedsCode || state is PairingViewModel.State.Rejected
        codeInput.isEnabled = entering
        serverUrlInput.isEnabled = entering
        pairButton.isEnabled = entering

        // While a claim is in flight every entry control is disabled, and a disabled
        // control cannot hold D-pad focus. "Stop trying" is then the only way out of
        // an unbounded retry loop, so it must both appear AND take focus — on a TV
        // there is no cursor, and an unfocused button is a button that does not exist.
        val claiming = state is PairingViewModel.State.Claiming || state is PairingViewModel.State.Retrying
        cancelButton.visibility = if (claiming) View.VISIBLE else View.GONE
        if (claiming && !cancelButton.hasFocus()) cancelButton.requestFocus()

        when (state) {
            is PairingViewModel.State.Loading ->
                status.text = getString(R.string.status_loading)

            is PairingViewModel.State.NeedsCode -> {
                status.text = getString(R.string.status_enter_code)
                deviceIdLabel.text = getString(R.string.device_id_label, shortDeviceId(state.deviceId))
                if (serverUrlInput.text.toString() != state.serverUrl) {
                    serverUrlInput.setText(state.serverUrl)
                }
                if (!codeInput.hasFocus()) codeInput.requestFocus()
            }

            is PairingViewModel.State.Claiming ->
                status.text = getString(R.string.status_claiming)

            is PairingViewModel.State.Retrying -> {
                val template = when (state.cause) {
                    PairingViewModel.RetryCause.UNREACHABLE -> R.string.status_retrying_unreachable
                    PairingViewModel.RetryCause.RATE_LIMITED -> R.string.status_retrying_rate_limited
                    PairingViewModel.RetryCause.NOT_OUR_SERVER -> R.string.status_retrying_not_our_server
                }
                status.text = getString(template, state.attempt, (state.nextRetryInMs / 1000).toInt())
            }

            is PairingViewModel.State.Rejected -> {
                status.text = when (val failure = state.failure) {
                    // The server's own words, so "expired", "already claimed" and
                    // "not valid" stay distinguishable instead of collapsing into one
                    // house-written sentence.
                    is PairingViewModel.Failure.CodeRefused ->
                        getString(R.string.rejected_code, failure.serverMessage)
                    is PairingViewModel.Failure.InsecureOrigin ->
                        getString(R.string.rejected_insecure_origin)
                }
                // The code is left in place and selected rather than cleared: a mistyped
                // character is the common case, and typing over a selection replaces it.
                codeInput.requestFocus()
                codeInput.selectAll()
            }

            is PairingViewModel.State.Paired -> {
                if (isFinishing) return@with
                startActivity(Intent(this@PairingActivity, KdsActivity::class.java))
                finish()
            }
        }
    }

    /** Enough of the id to match this screen against the dashboard's list, not the whole UUID. */
    private fun shortDeviceId(id: String) = id.take(8)
}
