package com.restrobomb.printagent.pairing

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.fragment.app.Fragment
import androidx.fragment.app.viewModels
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.databinding.FragmentPairingBinding
import kotlinx.coroutines.launch

class PairingFragment : Fragment() {
    private var _binding: FragmentPairingBinding? = null
    private val binding get() = _binding!!

    private val viewModel: PairingViewModel by viewModels(
        factoryProducer = {
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : androidx.lifecycle.ViewModel> create(modelClass: Class<T>): T =
                    PairingViewModel(PrefsStore(requireContext().applicationContext)) as T
            }
        }
    )

    private lateinit var scanner: QrScanner

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View {
        _binding = FragmentPairingBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        scanner = QrScanner(this) { payload ->
            viewModel.parseQrPayload(payload)?.let { (url, code) ->
                binding.serverUrl.setText(url)
                binding.pairCode.setText(code)
                binding.submitBtn.performClick()
            }
        }
        binding.scanQrBtn.setOnClickListener { scanner.launch() }
        binding.submitBtn.setOnClickListener {
            val url = binding.serverUrl.text?.toString().orEmpty().trim()
            val code = binding.pairCode.text?.toString().orEmpty().trim()
            if (url.isBlank() || code.isBlank()) return@setOnClickListener
            viewModel.submit(url, code)
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(androidx.lifecycle.Lifecycle.State.STARTED) {
                viewModel.state.collect { state ->
                    binding.progress.visibility = if (state is PairingViewModel.State.Submitting) View.VISIBLE else View.GONE
                    binding.submitBtn.isEnabled = state !is PairingViewModel.State.Submitting
                    binding.errorText.visibility = if (state is PairingViewModel.State.Error) View.VISIBLE else View.GONE
                    if (state is PairingViewModel.State.Error) binding.errorText.text = state.message
                    if (state is PairingViewModel.State.Success) {
                        // Navigate to ChoosePrinter — wired in Task 7
                        (activity as? com.restrobomb.printagent.MainActivity)?.onPairedSuccessfully()
                    }
                }
            }
        }
    }

    override fun onDestroyView() { super.onDestroyView(); _binding = null }
}
