package com.restrobomb.printagent.pairing

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.restrobomb.printagent.BuildConfig
import com.restrobomb.printagent.data.PrefsStore
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import org.json.JSONObject

class PairingViewModel(
    private val prefs: PrefsStore,
    private val api: PairingApi = PairingApi(),
) : ViewModel() {

    sealed class State {
        object Idle : State()
        object Submitting : State()
        data class Success(val deviceLabel: String) : State()
        data class Error(val message: String) : State()
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state

    /** QR payload is a JSON string {v:1, url, code}. Returns (serverUrl, code) or null if malformed. */
    fun parseQrPayload(payload: String): Pair<String, String>? {
        return runCatching {
            val json = JSONObject(payload)
            if (json.optInt("v") != 1) return null
            val url = json.optString("url").takeIf { it.isNotBlank() } ?: return null
            val code = json.optString("code").takeIf { it.isNotBlank() } ?: return null
            url to code
        }.getOrNull()
    }

    fun submit(serverUrl: String, code: String) {
        if (_state.value is State.Submitting) return
        _state.value = State.Submitting
        viewModelScope.launch {
            val agentId = prefs.agentId()
            val result = api.claim(serverUrl, code, agentId, BuildConfig.VERSION_NAME)
            _state.value = when (result) {
                is ClaimResult.Ok -> {
                    prefs.saveAgentConfig(result.token, result.serverUrl)
                    State.Success(deviceLabel = "Android v${BuildConfig.VERSION_NAME}")
                }
                is ClaimResult.Error -> {
                    val msg = when {
                        result.message.contains("invalid_or_expired") ->
                            "That code expired or was already used. Generate a new one from the dashboard."
                        result.statusCode == 409 ->
                            "Someone else already paired with this code."
                        result.statusCode == 0 -> "Network error: ${result.message}"
                        else -> result.message
                    }
                    State.Error(msg)
                }
            }
        }
    }

    fun resetError() { if (_state.value is State.Error) _state.value = State.Idle }
}
