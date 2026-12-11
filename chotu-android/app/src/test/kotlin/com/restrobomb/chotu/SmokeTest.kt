package com.restrobomb.chotu

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Proves the toolchain resolves and JVM unit tests run, before any real code
 * depends on it. Every later task's tests live on this path.
 */
class SmokeTest {
    @Test
    fun toolchainRunsUnitTests() {
        assertEquals(4, 2 + 2)
    }
}
