package com.restrobomb.chotu.setup

import android.annotation.SuppressLint
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Walks the operator through the switches that keep Chotu alive on their phone.
 *
 * Deliberately re-checks on every resume rather than trusting that tapping the
 * button worked — the user may land in the settings screen and back out without
 * changing anything, and "we showed them the screen" is not the same as "it is
 * actually on".
 */
class SetupActivity : AppCompatActivity() {

    private lateinit var container: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 48)
        }
        setContentView(container)
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun isIgnoringBatteryOptimisation(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pm.isIgnoringBatteryOptimizations(packageName)
        } else {
            true // pre-M had no Doze to exempt from
        }
    }

    private fun render() {
        container.removeAllViews()
        val steps = pendingSteps(isIgnoringBatteryOptimisation(), Build.MANUFACTURER)

        addHeading(if (steps.isEmpty()) "Chotu is set up" else "Two minutes of setup")
        if (steps.isEmpty()) {
            addBody("Chotu can keep listening with the screen locked and the phone in your pocket.")
        } else {
            addBody("Your phone will stop Chotu from listening in the background unless you allow it.")
            steps.forEach { step ->
                addHeading(step.title)
                addBody(step.instruction)
                addButton(step.title) { open(step) }
            }
        }
        renderConnection()
    }

    /**
     * Connection settings, so a build can be pointed at a laptop over `adb reverse`,
     * at staging, or at production without a rebuild. Until there is a real login,
     * this is also how the token gets in.
     */
    private fun renderConnection() {
        val config = com.restrobomb.chotu.data.Config(this)

        addHeading("Connection")
        addBody("Server, and the staff token Chotu signs in with.")

        val serverField = addField("Server URL", config.serverUrl)
        val tokenField = addField("Staff token (JWT)", config.token)
        val ridField = addField("Restaurant ID", config.restaurantId)
        val stationField = addField("Station (optional)", config.stationName ?: "")

        addButton("Save") {
            config.serverUrl = serverField.text.toString().trim()
            config.token = tokenField.text.toString().trim()
            config.restaurantId = ridField.text.toString().trim()
            config.stationName = stationField.text.toString().trim().ifEmpty { null }
            android.widget.Toast
                .makeText(this, "Saved. Device ID ${config.deviceId.take(8)}…", android.widget.Toast.LENGTH_LONG)
                .show()
        }
        addButton("Start Chotu") { com.restrobomb.chotu.service.ChotuService.start(this) }
        addButton("Stop Chotu") {
            startService(
                android.content.Intent(this, com.restrobomb.chotu.service.ChotuService::class.java)
                    .setAction(com.restrobomb.chotu.service.ChotuService.ACTION_STOP),
            )
        }
    }

    private fun addField(hint: String, value: String) = android.widget.EditText(this).apply {
        this.hint = hint
        setText(value)
        setSingleLine()
        container.addView(this)
    }

    private fun open(step: SetupStep) = when (step) {
        SetupStep.BATTERY_OPTIMISATION -> openBatteryOptimisation()
        SetupStep.OEM_AUTOSTART -> openOemAutostart()
    }

    @SuppressLint("BatteryLife")
    private fun openBatteryOptimisation() {
        // Sideloaded like the print agent, so the direct request intent is available
        // to us — Play Store policy restricts it, distribution here does not.
        val direct = Intent(
            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            Uri.parse("package:$packageName"),
        )
        if (!safeStart(direct)) {
            safeStart(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun openOemAutostart() {
        val oem = oemAutostartFor(Build.MANUFACTURER) ?: return
        val intent = Intent().setComponent(ComponentName(oem.packageName, oem.className))
        if (!safeStart(intent)) {
            // OEMs rename these activities between versions. Falling back to the
            // app's own settings page is better than a dead button.
            safeStart(
                Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:$packageName"),
                ),
            )
        }
    }

    /** OEM components vary by firmware version; a missing one must not crash setup. */
    private fun safeStart(intent: Intent): Boolean = try {
        startActivity(intent)
        true
    } catch (_: Exception) {
        false
    }

    private fun addHeading(text: String) = container.addView(
        TextView(this).apply {
            this.text = text
            textSize = 20f
            setPadding(0, 32, 0, 8)
        },
    )

    private fun addBody(text: String) = container.addView(
        TextView(this).apply {
            this.text = text
            textSize = 15f
            setPadding(0, 0, 0, 16)
        },
    )

    private fun addButton(label: String, onClick: () -> Unit) = container.addView(
        Button(this).apply {
            text = label
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT,
            )
            setOnClickListener { onClick() }
        },
    )
}
