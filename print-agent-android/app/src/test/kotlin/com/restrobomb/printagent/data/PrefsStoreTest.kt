package com.restrobomb.printagent.data

import org.junit.Assert.assertEquals
import org.junit.Test

class PrefsStoreTest {
    @Test fun printerConfigShape() {
        val p = PrinterConfig(mac = "AA:BB", name = "POS-58", kind = PrinterKind.SPP)
        assertEquals("AA:BB", p.mac)
        assertEquals(PrinterKind.SPP, p.kind)
    }

    @Test fun agentConfigShape() {
        val a = AgentConfig(agentToken = "tok", serverUrl = "https://x", agentId = "id")
        assertEquals("tok", a.agentToken)
    }
}
