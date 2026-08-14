package com.restrobomb.chotu.service

/**
 * What Chotu is doing right now.
 *
 * This drives the foreground notification, which is the ONLY surface a staff
 * member has — the phone lives in an apron with the screen locked. A state that
 * reads the same whether Chotu is working or dead is worse than useless, so
 * every state is distinguishable and failures always say why.
 */
sealed class ServiceState {
    object Idle : ServiceState()
    object Connecting : ServiceState()
    object Listening : ServiceState()
    object Muted : ServiceState()
    data class Failed(val reason: String) : ServiceState()

    /** True only when the mic is genuinely open and the wake model is being fed. */
    val isHearing: Boolean get() = this is Listening
}

fun notificationTextFor(state: ServiceState): String = when (state) {
    ServiceState.Idle -> "Chotu is off"
    ServiceState.Connecting -> "Connecting…"
    // Names the phrase: staff forget it, and there is nowhere else to look.
    ServiceState.Listening -> "Listening for \"Suno Chotu\""
    ServiceState.Muted -> "Muted — not listening"
    is ServiceState.Failed -> "Not listening — ${state.reason}"
}
