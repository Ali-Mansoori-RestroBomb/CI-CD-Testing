package com.restrobomb.printagent.pairing

import org.junit.Assert.*
import org.junit.Test
import io.mockk.mockk

class PairingViewModelTest {
    @Test fun parseQrPayloadValidPayload() {
        val vm = PairingViewModel(mockk(relaxed = true))
        val r = vm.parseQrPayload("""{"v":1,"url":"https://api.x","code":"F2K9XQ"}""")
        assertNotNull(r)
        assertEquals("https://api.x", r!!.first)
        assertEquals("F2K9XQ", r.second)
    }

    @Test fun parseQrPayloadWrongVersionReturnsNull() {
        val vm = PairingViewModel(mockk(relaxed = true))
        assertNull(vm.parseQrPayload("""{"v":2,"url":"x","code":"y"}"""))
    }

    @Test fun parseQrPayloadGarbageReturnsNull() {
        val vm = PairingViewModel(mockk(relaxed = true))
        assertNull(vm.parseQrPayload("not json"))
    }
}
