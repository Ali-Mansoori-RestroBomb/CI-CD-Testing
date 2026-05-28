package com.restrobomb.printagent.pairing

import androidx.activity.result.ActivityResultLauncher
import androidx.fragment.app.Fragment
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

class QrScanner(
    fragment: Fragment,
    private val onScanned: (String) -> Unit,
) {
    private val launcher: ActivityResultLauncher<ScanOptions> =
        fragment.registerForActivityResult(ScanContract()) { result ->
            result.contents?.let(onScanned)
        }

    fun launch() {
        val opts = ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("Point at the QR code on the dashboard")
            setOrientationLocked(false)
            setBeepEnabled(false)
        }
        launcher.launch(opts)
    }
}
