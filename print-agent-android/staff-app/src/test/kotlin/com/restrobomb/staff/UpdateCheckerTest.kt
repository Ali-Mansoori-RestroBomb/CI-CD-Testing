package com.restrobomb.staff

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCheckerTest {
    @Test fun `parses the staffApp entry and ignores other device kinds`() {
        val body = """{"posShell":{"latest":"9.0.0","url":"https://x/pos.apk"},
            "staffApp":{"latest":"1.2.0","url":"https://x/staff.apk"}}"""
        val info = UpdateChecker.parse(body, "1.0.0")!!
        assertTrue(info.latestVersion == "1.2.0" && info.downloadUrl == "https://x/staff.apk")
    }

    @Test fun `nothing when current, ahead, unconfigured, or key missing`() {
        val body = """{"staffApp":{"latest":"1.2.0","url":"https://x/staff.apk"}}"""
        assertTrue(UpdateChecker.parse(body, "1.2.0") == null)
        assertTrue(UpdateChecker.parse(body, "1.2.0-debug") == null)
        assertTrue(UpdateChecker.parse(body, "2.0.0") == null)
        assertTrue(UpdateChecker.parse("""{"staffApp":{"latest":"0.0.0","url":null}}""", "1.0.0") == null)
        assertTrue(UpdateChecker.parse("""{"posShell":{"latest":"9.0.0","url":"u"}}""", "1.0.0") == null)
        assertTrue(UpdateChecker.parse("garbage", "1.0.0") == null)
    }

    @Test fun `only an https download url is offered`() {
        assertTrue(UpdateChecker.parse("""{"staffApp":{"latest":"1.2.0","url":"http://x/staff.apk"}}""", "1.0.0") == null)
        assertTrue(UpdateChecker.parse("""{"staffApp":{"latest":"1.2.0","url":"intent://x"}}""", "1.0.0") == null)
    }

    @Test fun `semver compare`() {
        assertTrue(UpdateChecker.isNewerSemver("1.10.0", "1.9.0"))
        assertFalse(UpdateChecker.isNewerSemver("1.0.0", "1.0.0"))
    }
}
