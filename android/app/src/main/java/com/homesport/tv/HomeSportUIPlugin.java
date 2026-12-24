package com.homesport.tv;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "HomeSportUI")
public class HomeSportUIPlugin extends Plugin {

    @PluginMethod
    public void isTv(PluginCall call) {
        JSObject result = new JSObject();
        boolean tv = false;
        if (getActivity() instanceof MainActivity) {
            tv = ((MainActivity) getActivity()).isTvDevice();
        }
        result.put("isTv", tv);
        call.resolve(result);
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String mode = call.getString("mode", "dark");
        if (getActivity() instanceof MainActivity) {
            MainActivity activity = (MainActivity) getActivity();
            activity.runOnUiThread(() -> activity.applySystemBarTheme(mode));
        }
        call.resolve();
    }
}
