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
    /**
     * Hearing through the phone's own mic. [loud]: speaking on the loudspeaker
     * (else the quiet call speaker). [chosen]: the person picked loudspeaker mode,
     * as opposed to having no earpiece linked.
     */
    data class ListeningOnPhone(val loud: Boolean = true, val chosen: Boolean = false) : ServiceState()
    object Muted : ServiceState()
    /** Recording a person's voiceprint on this phone. */
    data class Enrolling(val name: String, val clipsDone: Int, val clips: Int = 3) : ServiceState()
    data class Failed(val reason: String) : ServiceState()

    /** True only when the mic is genuinely open and the wake model is being fed. */
    val isHearing: Boolean get() = this is Listening || this is ListeningOnPhone
}

fun notificationTextFor(state: ServiceState): String = when (state) {
    ServiceState.Idle -> "Chotu is off"
    ServiceState.Connecting -> "Connecting…"
    // Names the phrase: staff forget it, and there is nowhere else to look.
    ServiceState.Listening -> "Listening for \"Suno Chotu\", or press the earpiece button"
    // Says what is missing AND that Chotu still works — a solo counter with no
    // earpiece is a real setup, not an error.
    is ServiceState.ListeningOnPhone -> when {
        state.chosen -> "Loudspeaker mode — Chotu speaks out loud, listening on the phone mic."
        state.loud -> "No earpiece — speaking on the loudspeaker. Connect one for private whispers."
        else -> "No earpiece — whispers on the call speaker. Hold the phone to your ear."
    }
    ServiceState.Muted -> "Muted — not listening"
    is ServiceState.Enrolling ->
        "Recording ${state.name}'s voice — keep talking (${state.clipsDone}/${state.clips})"
    is ServiceState.Failed -> "Not listening — ${state.reason}"
}
