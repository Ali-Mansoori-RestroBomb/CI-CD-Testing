package com.restrobomb.printagent.status

import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.fragment.app.Fragment
import androidx.fragment.app.viewModels
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.DividerItemDecoration
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.snackbar.Snackbar
import com.restrobomb.printagent.R
import com.restrobomb.printagent.data.RecentPrint
import com.restrobomb.printagent.databinding.FragmentStatusBinding
import com.restrobomb.printagent.service.SocketIoClient
import com.restrobomb.printagent.update.UpdateInfo
import kotlinx.coroutines.launch
import java.util.concurrent.TimeUnit

class StatusFragment : Fragment() {

    private var _binding: FragmentStatusBinding? = null
    private val binding get() = _binding!!

    private val viewModel: StatusViewModel by viewModels()

    private lateinit var recentAdapter: RecentPrintAdapter

    override fun onCreateView(
        inflater: LayoutInflater,
        container: ViewGroup?,
        savedInstanceState: Bundle?,
    ): View {
        _binding = FragmentStatusBinding.inflate(inflater, container, false)
        return binding.root
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)

        // RecyclerView setup
        recentAdapter = RecentPrintAdapter()
        binding.recentList.apply {
            layoutManager = LinearLayoutManager(requireContext())
            adapter = recentAdapter
            addItemDecoration(DividerItemDecoration(requireContext(), DividerItemDecoration.VERTICAL))
        }

        // Reconnect button
        binding.reconnectBtn.setOnClickListener {
            viewModel.reconnect()
        }

        // Test print button
        binding.testPrintBtn.setOnClickListener {
            binding.testPrintBtn.isEnabled = false
            viewModel.testPrint { success, error ->
                // Post back to main thread — testPrint callback runs on viewModelScope
                binding.testPrintBtn.isEnabled = true
                if (success) {
                    Snackbar.make(binding.root, R.string.status_test_ok, Snackbar.LENGTH_SHORT).show()
                } else {
                    val msg = getString(R.string.status_test_fail_prefix) + (error ?: "unknown error")
                    Snackbar.make(binding.root, msg, Snackbar.LENGTH_LONG).show()
                }
            }
        }

        // Collect state
        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                viewModel.fullState.collect { state ->
                    renderState(state)
                }
            }
        }
    }

    override fun onDestroyView() {
        super.onDestroyView()
        _binding = null
    }

    // ---- Rendering -----------------------------------------------------------------

    private fun renderState(state: StatusUiState) {
        renderConnState(state.connState)
        renderPrinter(state.printerName)
        renderRecentPrints(state.recentPrints)
        renderUpdateBanner(state.updateInfo)
    }

    private fun renderConnState(connState: SocketIoClient.ConnState) {
        val (label, color) = when (connState) {
            SocketIoClient.ConnState.Connected ->
                getString(R.string.status_connected) to Color.parseColor("#22C55E") // green-500

            SocketIoClient.ConnState.Connecting ->
                getString(R.string.status_connecting) to Color.parseColor("#EAB308") // yellow-500

            SocketIoClient.ConnState.Disconnected ->
                getString(R.string.status_disconnected) to Color.parseColor("#6B7280") // gray-500

            is SocketIoClient.ConnState.Failed -> {
                val reason = connState.reason.take(60)
                "${getString(R.string.status_offline_prefix)} ($reason)" to Color.parseColor("#EF4444") // red-500
            }
        }

        binding.connLabel.text = label
        binding.connDot.backgroundTintList = ColorStateList.valueOf(color)
    }

    private fun renderPrinter(printerName: String?) {
        binding.printerLabel.text = if (printerName != null) {
            getString(R.string.status_printer_prefix) + printerName
        } else {
            getString(R.string.status_no_printer)
        }
    }

    private fun renderUpdateBanner(info: UpdateInfo?) {
        if (info == null) {
            binding.updateBanner.visibility = View.GONE
        } else {
            binding.updateBanner.visibility = View.VISIBLE
            binding.updateBanner.text =
                getString(R.string.status_update_available) + " (${info.latestVersion})"
            binding.updateBanner.setOnClickListener {
                // V1: open URL in browser so the user can download and install manually.
                // TODO(update-v2): silent install via FileProvider + ACTION_INSTALL_PACKAGE.
                val intent = Intent(Intent.ACTION_VIEW, Uri.parse(info.downloadUrl))
                startActivity(intent)
            }
        }
    }

    private fun renderRecentPrints(prints: List<RecentPrint>) {
        if (prints.isEmpty()) {
            binding.emptyText.visibility = View.VISIBLE
            binding.recentList.visibility = View.GONE
        } else {
            binding.emptyText.visibility = View.GONE
            binding.recentList.visibility = View.VISIBLE
            recentAdapter.submitList(prints)
        }
    }
}

// ---- RecyclerView adapter ----------------------------------------------------------

private class RecentPrintAdapter : RecyclerView.Adapter<RecentPrintAdapter.ViewHolder>() {

    private val items = mutableListOf<RecentPrint>()

    fun submitList(list: List<RecentPrint>) {
        items.clear()
        items.addAll(list)
        notifyDataSetChanged()
    }

    inner class ViewHolder(itemView: View) : RecyclerView.ViewHolder(itemView) {
        val statusIcon: TextView = itemView.findViewById(R.id.statusIcon)
        val jobLabel: TextView = itemView.findViewById(R.id.jobLabel)
        val timestamp: TextView = itemView.findViewById(R.id.timestamp)
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
        val view = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_recent_print, parent, false)
        return ViewHolder(view)
    }

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        val print = items[position]
        holder.statusIcon.text = if (print.success) "✅" else "❌" // ✅ / ❌
        holder.jobLabel.text = print.label
        holder.jobLabel.setTextColor(
            if (print.success) Color.parseColor("#111827") else Color.parseColor("#EF4444"),
        )
        holder.timestamp.text = formatRelativeTime(print.timestamp)
    }

    override fun getItemCount(): Int = items.size

    private fun formatRelativeTime(timestampMs: Long): String {
        val diffMs = System.currentTimeMillis() - timestampMs
        val minutes = TimeUnit.MILLISECONDS.toMinutes(diffMs)
        val hours = TimeUnit.MILLISECONDS.toHours(diffMs)
        return when {
            diffMs < 60_000L -> "just now"
            minutes < 60 -> "$minutes min ago"
            hours < 24 -> {
                val mins = minutes % 60
                if (mins == 0L) "${hours}h ago" else "${hours}h ${mins}m ago"
            }
            else -> {
                // Fall back to HH:MM
                val cal = java.util.Calendar.getInstance()
                cal.timeInMillis = timestampMs
                String.format(
                    java.util.Locale.getDefault(),
                    "%02d:%02d",
                    cal.get(java.util.Calendar.HOUR_OF_DAY),
                    cal.get(java.util.Calendar.MINUTE),
                )
            }
        }
    }
}
