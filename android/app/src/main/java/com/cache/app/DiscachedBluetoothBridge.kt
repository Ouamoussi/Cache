package com.cache.app

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Exposes native Android Bluetooth capabilities to the Cache app via window.CacheAndroid
 * so Discached Mode can detect hardware support and bonded nearby peers.
 */
class DiscachedBluetoothBridge(private val context: Context) {

    private fun adapter(): BluetoothAdapter? {
        val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        return manager?.adapter
    }

    @JavascriptInterface
    fun isNativeAndroid(): Boolean = true

    @JavascriptInterface
    fun isBluetoothEnabled(): Boolean {
        return try {
            adapter()?.isEnabled == true
        } catch (_: SecurityException) {
            false
        }
    }

    @SuppressLint("MissingPermission")
    @JavascriptInterface
    fun getBondedDevicesJson(): String {
        val result = JSONArray()
        val hasPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(
                context,
                android.Manifest.permission.BLUETOOTH_CONNECT
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
        if (!hasPerm) return result.toString()

        val devices = adapter()?.bondedDevices ?: return result.toString()
        for (device in devices) {
            val obj = JSONObject()
            obj.put("name", device.name ?: "Unnamed Device")
            obj.put("address", device.address)
            result.put(obj)
        }
        return result.toString()
    }
}
