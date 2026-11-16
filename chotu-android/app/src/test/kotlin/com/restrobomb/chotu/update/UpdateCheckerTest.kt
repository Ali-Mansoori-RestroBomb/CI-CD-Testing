package com.restrobomb.chotu.update

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test

/**
 * #164. Chotu had no update path at all: a staff phone could only be updated
 * over a cable.
 *
 * The fetch is injected so the decision is testable without a network. The print
 * agent's equivalent opens the URL itself, which is why none of its logic has a
 * test — the one part that can be wrong is the comparison.
 */
class UpdateCheckerTest {

    private fun body(chotu: String?, android: String? = null) = buildString {
        append("{")
        if (android != null) append(""""android":$android,""")
        append(""""posShell":{"latest":"9.9.9","url":"https://x/pos.apk"}""")
        if (chotu != null) append(""","chotu":$chotu""")
        append("}")
    }

    private fun checker(json: String?) = UpdateChecker(fetch = { json })

    @Test
    fun `offers the newer chotu build`() = runTest {
        val got = checker(body("""{"latest":"0.2.0","url":"https://x/chotu.apk"}""")).check("https://s", "0.1.0")
        assertEquals("0.2.0", got?.latestVersion)
        assertEquals("https://x/chotu.apk", got?.downloadUrl)
    }

    /**
     * The one that would actually hurt. com.restrobomb.chotu is a different
     * applicationId from com.restrobomb.printagent, so installing the print
     * agent's APK would put a second app on the phone beside Chotu and the
     * captain's Chotu would never update.
     */
    @Test
    fun `never reads the print agent's key, even when chotu is absent`() = runTest {
        val json = body(chotu = null, android = """{"latest":"9.9.9","url":"https://x/agent.apk"}""")
        assertNull(checker(json).check("https://s", "0.1.0"))
    }

    @Test
    fun `no update when the published build is the same or older`() = runTest {
        val same = """{"latest":"0.1.0","url":"https://x/c.apk"}"""
        assertNull(checker(body(same)).check("https://s", "0.1.0"))
        val older = """{"latest":"0.0.9","url":"https://x/c.apk"}"""
        assertNull(checker(body(older)).check("https://s", "0.1.0"))
    }

    @Test
    fun `no update when the url is missing — nothing to send anyone to`() = runTest {
        assertNull(checker(body("""{"latest":"0.2.0","url":null}""")).check("https://s", "0.1.0"))
        assertNull(checker(body("""{"latest":"0.2.0"}""")).check("https://s", "0.1.0"))
    }

    @Test
    fun `a failed fetch or junk body is no information, not no update`() = runTest {
        assertNull(checker(null).check("https://s", "0.1.0"))
        assertNull(checker("not json").check("https://s", "0.1.0"))
        assertNull(checker("{}").check("https://s", "0.1.0"))
    }

    /**
     * The field builds are signed with a debug key and named like "1.0.0-DEBUG"
     * (see the print agent). A suffix must not read as a different version, or
     * every launch would offer an update the phone already has.
     */
    @Test
    fun `a build suffix does not make a version newer`() {
        val u = UpdateChecker(fetch = { null })
        assertFalse(u.isNewerSemver("1.0.0", "1.0.0-DEBUG"))
        assertFalse(u.isNewerSemver("1.0.0-DEBUG", "1.0.0"))
        assertTrue(u.isNewerSemver("1.0.1", "1.0.0-DEBUG"))
        assertTrue(u.isNewerSemver("1.1.0", "1.0.9"))
        assertFalse(u.isNewerSemver("0.9.9", "1.0.0"))
    }

    @Test
    fun `a shorter version is not newer than a longer one that matches`() {
        val u = UpdateChecker(fetch = { null })
        assertFalse(u.isNewerSemver("1.0", "1.0.0"))
        assertTrue(u.isNewerSemver("1.0.1", "1.0"))
    }
}
