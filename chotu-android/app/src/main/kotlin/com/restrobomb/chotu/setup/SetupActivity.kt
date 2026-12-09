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
        renderPeople()
        renderConnection()
    }

    /**
     * Who is on this phone. Each person checked in by logging in themselves; Chotu
     * speaks to all of them and tells their voices apart.
     */
    private fun renderPeople() {
        val store = com.restrobomb.chotu.data.PeopleStore(this)
        val roster = store.all()
        addHeading("People on this phone")
        addBody(
            if (roster.isEmpty()) "Nobody yet. Log in on the dashboard to start Chotu."
            else roster.joinToString("\n") { "• ${it.name.ifBlank { "Staff ${it.staffId.takeLast(4)}" }}" },
        )
        addButton("Check in another person") {
            startActivity(
                Intent(this, com.restrobomb.chotu.ui.WebAppActivity::class.java)
                    .setAction(com.restrobomb.chotu.ui.WebAppActivity.ACTION_CHECK_IN)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
            finish()
        }
        val enrolled = com.restrobomb.chotu.speaker.PrintStore(this).all()
        if (roster.size > 1) {
            addBody("On a shared phone Chotu needs each person's voice. Tap, then talk normally for about ten seconds.")
        }
        roster.forEach { p ->
            val who = p.name.ifBlank { "Staff ${p.staffId.takeLast(4)}" }
            val has = enrolled[p.staffId].orEmpty().isNotEmpty()
            addButton(if (has) "Re-record $who's voice" else "Record $who's voice") {
                com.restrobomb.chotu.service.ChotuService.enrol(this, p.staffId)
                android.widget.Toast.makeText(this, "$who: talk normally for about ten seconds", android.widget.Toast.LENGTH_LONG).show()
            }
        }
        roster.forEach { p ->
            addButton("Check out ${p.name.ifBlank { "Staff ${p.staffId.takeLast(4)}" }}") {
                store.checkOut(p.staffId)
                com.restrobomb.chotu.service.ChotuService.rosterChanged(this)
                render()
            }
        }
    }

    /**
     * Which server to open. Kept configurable so one APK can be pointed at UAT,
     * a laptop over `adb reverse`, or production without a rebuild.
     *
     * There is no token field: sign-in happens on the dashboard in the WebView,
     * and the native layer inherits that session via /auth/socket-token.
     */
    private fun renderConnection() {
        val config = com.restrobomb.chotu.data.Config(this)

        addHeading("Connection")
        addBody("Which server to open. You sign in on the dashboard itself — Chotu inherits that login.")

        val serverField = addField("Server URL", config.serverUrl)
        val stationField = addField("Station (optional)", config.stationName ?: "")

        addButton("Save") {
            config.serverUrl = serverField.text.toString().trim()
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
