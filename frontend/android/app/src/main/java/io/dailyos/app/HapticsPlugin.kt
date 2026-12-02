package io.dailyos.app

import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.View
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "Haptics")
class HapticsPlugin : Plugin() {
    @PluginMethod
    fun fireHaptic(call: PluginCall) {
        val kind = call.getString("kind")
        val feedback = when (kind) {
            "lift" -> HapticFeedbackConstants.LONG_PRESS
            "tick" -> HapticFeedbackConstants.KEYBOARD_TAP
            "drop" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.GESTURE_END else HapticFeedbackConstants.VIRTUAL_KEY
            "success" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.KEYBOARD_TAP
            "cancel" -> if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
            else -> {
                call.reject("kind must be lift, tick, drop, success, or cancel")
                return
            }
        }
        val view: View? = activity?.window?.decorView
        val performed = view?.performHapticFeedback(feedback) ?: false
        call.resolve(JSObject().put("performed", performed))
    }
}
