package com.restrobomb.printagent

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.restrobomb.printagent.data.PrefsStore
import com.restrobomb.printagent.pairing.PairingFragment
import com.restrobomb.printagent.printer.ChoosePrinterFragment
import com.restrobomb.printagent.service.PrintAgentService
import com.restrobomb.printagent.status.StatusFragment
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { /* no-op; service handles graceful degrade */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        requestNotificationPermissionIfNeeded()
        if (savedInstanceState == null) routeToInitialFragment()
    }

    private fun routeToInitialFragment() = lifecycleScope.launch {
        val prefs = PrefsStore(applicationContext)
        val agent = prefs.agentConfig().first()
        val printer = prefs.printerConfig().first()
        val initial = when {
            agent == null -> PairingFragment()
            printer == null -> ChoosePrinterFragment()
            else -> {
                // Already fully set up — start the service if not running.
                startForegroundServiceCompat()
                StatusFragment()
            }
        }
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, initial)
            .commit()
    }

    fun onPairedSuccessfully() {
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, ChoosePrinterFragment())
            .commit()
    }

    fun onPrinterChosen() {
        startForegroundServiceCompat()
        supportFragmentManager.beginTransaction()
            .replace(R.id.fragmentContainer, StatusFragment())
            .commit()
    }

    private fun startForegroundServiceCompat() {
        val intent = Intent(this, PrintAgentService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (!granted) notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
}
