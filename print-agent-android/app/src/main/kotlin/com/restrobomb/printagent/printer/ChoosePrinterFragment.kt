package com.restrobomb.printagent.printer

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.fragment.app.Fragment
import androidx.fragment.app.viewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.snackbar.Snackbar
import com.restrobomb.printagent.MainActivity
import com.restrobomb.printagent.R
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.databinding.FragmentChoosePrinterBinding
import kotlinx.coroutines.launch

class ChoosePrinterFragment : Fragment() {

    private var _binding: FragmentChoosePrinterBinding? = null
    private val binding get() = _binding!!

    // Registered at field-init time (before onCreateView) as required for proper lifecycle
    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { grants ->
            val allGranted = grants.values.all { it }
            if (allGranted) {
                viewModel.startScan()
            } else {
                showPermissionDenied()
            }
        }

    private val viewModel: ChoosePrinterViewModel by viewModels(
        factoryProducer = {
            object : ViewModelProvider.Factory {
                @Suppress("UNCHECKED_CAST")
                override fun <T : androidx.lifecycle.ViewModel> create(modelClass: Class<T>): T {
                    val ctx = requireContext().applicationContext
                    val prefs = PrefsStore(ctx)
                    val discovery = BtDiscovery(ctx)
                    val client = BtPrinterClient(ctx)
                    return ChoosePrinterViewModel(prefs, discovery, client) as T
                }
            }
        }
    )

    private lateinit var deviceAdapter: DeviceAdapter

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        _binding = FragmentChoosePrinterBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        deviceAdapter = DeviceAdapter { device ->
            viewModel.pair(device)
        }
        binding.devicesList.apply {
            layoutManager = LinearLayoutManager(requireContext())
            adapter = deviceAdapter
        }

        binding.scanBtn.setOnClickListener {
            checkPermissionsAndScan()
        }

        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.state.collect { state ->
                    renderState(state)
                }
            }
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    // ---- Permission handling -------------------------------------------------------

    private fun checkPermissionsAndScan() {
        val required = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
            )
        } else {
            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }

        val allGranted = required.all { perm ->
            ContextCompat.checkSelfPermission(requireContext(), perm) == PackageManager.PERMISSION_GRANTED
        }

        if (allGranted) {
            viewModel.startScan()
        } else {
            permissionLauncher.launch(required)
        }
    }

    private fun showPermissionDenied() {
        binding.errorText.visibility = View.VISIBLE
        binding.errorText.text = getString(R.string.bt_permission_required)

        Snackbar.make(binding.root, R.string.bt_permission_required, Snackbar.LENGTH_LONG)
            .setAction(R.string.open_app_settings) {
                val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.fromParts("package", requireContext().packageName, null)
                }
                startActivity(intent)
            }
            .show()
    }

    // ---- State rendering -----------------------------------------------------------

    private fun renderState(state: ChoosePrinterViewModel.State) {
        when (state) {
            is ChoosePrinterViewModel.State.Idle -> {
                binding.progress.visibility = View.GONE
                binding.errorText.visibility = View.GONE
                binding.scanBtn.isEnabled = true
            }

            is ChoosePrinterViewModel.State.Scanning -> {
                binding.progress.visibility = View.VISIBLE
                binding.errorText.visibility = View.GONE
                binding.scanBtn.isEnabled = false
                deviceAdapter.submitList(emptyList())
            }

            is ChoosePrinterViewModel.State.Devices -> {
                binding.progress.visibility = View.GONE
                binding.errorText.visibility = View.GONE
                binding.scanBtn.isEnabled = true
                deviceAdapter.submitList(state.list)
            }

            is ChoosePrinterViewModel.State.Pairing -> {
                binding.progress.visibility = View.VISIBLE
                binding.errorText.visibility = View.GONE
                binding.scanBtn.isEnabled = false
            }

            is ChoosePrinterViewModel.State.Error -> {
                binding.progress.visibility = View.GONE
                binding.errorText.visibility = View.VISIBLE
                binding.errorText.text = state.message
                binding.scanBtn.isEnabled = true
            }

            is ChoosePrinterViewModel.State.Done -> {
                (activity as? MainActivity)?.onPrinterChosen()
            }
        }
    }
}

// ---- RecyclerView adapter ----------------------------------------------------------

private class DeviceAdapter(
    private val onSelect: (DiscoveredDevice) -> Unit,
) : RecyclerView.Adapter<DeviceAdapter.ViewHolder>() {

    private val items = mutableListOf<DiscoveredDevice>()

    fun submitList(list: List<DiscoveredDevice>) {
        items.clear()
        items.addAll(list)
        notifyDataSetChanged()
    }

    inner class ViewHolder(itemView: View) : RecyclerView.ViewHolder(itemView) {
        val nameText: TextView = itemView.findViewById(R.id.deviceName)
        val macText: TextView = itemView.findViewById(R.id.deviceMac)
        val rssiText: TextView = itemView.findViewById(R.id.deviceRssi)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
        val view = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_bt_device, parent, false)
        return ViewHolder(view)
    }

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        val device = items[position]
        holder.nameText.text = device.name
        holder.macText.text = device.mac
        holder.rssiText.text = device.rssi?.let { "${it} dBm" } ?: ""
        holder.itemView.setOnClickListener { onSelect(device) }
    }

    override fun getItemCount(): Int = items.size
}
