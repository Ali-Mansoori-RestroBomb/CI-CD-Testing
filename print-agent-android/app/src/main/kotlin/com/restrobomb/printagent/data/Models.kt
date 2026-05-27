package com.restrobomb.printagent.data

enum class PrinterKind { SPP, BLE }

data class PrinterConfig(
    val mac: String,
    val name: String,
    val kind: PrinterKind,
)

data class AgentConfig(
    val agentToken: String,
    val serverUrl: String,
    val agentId: String,
)

data class RecentPrint(
    val jobId: String,
    val label: String,
    val success: Boolean,
    val errorMessage: String?,
    val timestamp: Long,
)
