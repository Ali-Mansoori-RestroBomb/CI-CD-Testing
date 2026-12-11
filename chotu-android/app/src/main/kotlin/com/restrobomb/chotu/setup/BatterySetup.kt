package com.restrobomb.chotu.setup

/**
 * Keeping Chotu alive on the phones staff actually carry.
 *
 * Android's own Doze exemption is only half the problem. MIUI, ColorOS,
 * Funtouch and friends run their own background killers on top, and those
 * dominate the Indian market — a service that behaves perfectly on stock
 * Android can be dead by hour three on a Redmi. There is no API to read or set
 * those OEM switches, so the only honest approach is to send the user straight
 * to the right screen and tell them exactly what to tap.
 *
 * Note this is prevention, not a guarantee. The real safety net is server-side:
 * when the socket dies the session goes 'away' and any open question escalates
 * to a human, so a killed phone surfaces instead of silently swallowing a ticket.
 */

/** The proprietary screen that holds an OEM's autostart / background switch. */
data class OemAutostart(val packageName: String, val className: String)

enum class SetupStep(val title: String, val instruction: String) {
    BATTERY_OPTIMISATION(
        "Allow Chotu to run in the background",
        "Android will otherwise put Chotu to sleep when the screen locks, and it will stop hearing you.",
    ),
    OEM_AUTOSTART(
        "Turn on Autostart for Chotu",
        "Your phone brand adds its own background limits on top of Android. Find Chotu in the list and switch it on.",
    ),
}

private val XIAOMI = OemAutostart(
    "com.miui.securitycenter",
    "com.miui.permcenter.autostart.AutoStartManagementActivity",
)
private val COLOR_OS = OemAutostart(
    "com.coloros.safecenter",
    "com.coloros.safecenter.permission.startup.StartupAppListActivity",
)
private val VIVO = OemAutostart(
    "com.vivo.permissionmanager",
    "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
)
private val ONEPLUS = OemAutostart(
    "com.oneplus.security",
    "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity",
)
private val HUAWEI = OemAutostart(
    "com.huawei.systemmanager",
    "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity",
)
private val SAMSUNG = OemAutostart(
    "com.samsung.android.lool",
    "com.samsung.android.sm.battery.ui.BatteryActivity",
)

/**
 * Redmi and POCO are MIUI under another name; realme is ColorOS. Matching on the
 * brand string alone would miss most of the phones this has to work on.
 */
fun oemAutostartFor(manufacturer: String): OemAutostart? =
    when (manufacturer.trim().lowercase()) {
        "xiaomi", "redmi", "poco" -> XIAOMI
        "oppo", "realme" -> COLOR_OS
        "vivo", "iqoo" -> VIVO
        "oneplus" -> ONEPLUS
        "huawei", "honor" -> HUAWEI
        "samsung" -> SAMSUNG
        else -> null
    }

/**
 * What the operator still has to do. Battery optimisation is detectable, so it
 * drops off the list once granted. OEM autostart is NOT readable by any API, so
 * it stays listed on those phones — better to ask again than to assume it was
 * done and have Chotu go quiet mid-service.
 */
fun pendingSteps(ignoringBatteryOptimisation: Boolean, manufacturer: String): List<SetupStep> =
    buildList {
        if (!ignoringBatteryOptimisation) add(SetupStep.BATTERY_OPTIMISATION)
        if (oemAutostartFor(manufacturer) != null) add(SetupStep.OEM_AUTOSTART)
    }
