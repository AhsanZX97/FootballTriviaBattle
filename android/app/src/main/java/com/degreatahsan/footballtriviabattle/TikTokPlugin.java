package com.degreatahsan.footballtriviabattle;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.tiktok.TikTokBusinessSdk;

/**
 * The TikTok App Events SDK, which attributes installs from TikTok ads.
 *
 * Nothing starts on its own: the web layer collects consent first
 * (src/services/consent.ts) and only then calls {@code start}. The SDK logs
 * install and launch events itself once initialised. Like Play Games, it stays
 * inert until its credential is filled in (res/values/tiktok_ads.xml), and it
 * must never be able to take the app down: failures are logged and swallowed.
 */
@CapacitorPlugin(name = "TikTok")
public class TikTokPlugin extends Plugin {

    private static final String TAG = "TikTokPlugin";

    /** Placeholder in res/values/tiktok_ads.xml before the Events Manager secret is set. */
    private static final String UNSET = "UNSET";

    /**
     * The IAB TCF values the consent form saved. The TCF spec fixes both the
     * keys and the file: the app's default SharedPreferences.
     */
    @PluginMethod
    public void readConsent(PluginCall call) {
        SharedPreferences prefs = getContext()
            .getSharedPreferences(getContext().getPackageName() + "_preferences", Context.MODE_PRIVATE);
        JSObject result = new JSObject();
        result.put("gdprApplies", prefs.getInt("IABTCF_gdprApplies", 0) == 1);
        result.put("purposeConsents", prefs.getString("IABTCF_PurposeConsents", ""));
        result.put("vendorConsents", prefs.getString("IABTCF_VendorConsents", ""));
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        String secret = getContext().getString(R.string.tiktok_app_secret);
        if (UNSET.equals(secret)) {
            call.resolve();
            return;
        }
        // The SDK registers lifecycle observers, which only the main thread may do.
        getActivity().runOnUiThread(() -> {
            try {
                TikTokBusinessSdk.TTConfig config =
                    new TikTokBusinessSdk.TTConfig(getActivity().getApplication(), secret)
                        .setAppId(getContext().getPackageName())
                        .setTTAppId(getContext().getString(R.string.tiktok_app_id));
                TikTokBusinessSdk.initializeSdk(config);
            } catch (Exception e) {
                Log.w(TAG, "TikTok SDK init failed", e);
            }
            call.resolve();
        });
    }

    /** Consent withdrawn: stop sending, drop what is queued, shut down. */
    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                if (TikTokBusinessSdk.isInitialized()) {
                    TikTokBusinessSdk.setSdkGlobalSwitch(false);
                    TikTokBusinessSdk.destroy();
                }
            } catch (Exception e) {
                Log.w(TAG, "TikTok SDK shutdown failed", e);
            }
            call.resolve();
        });
    }
}
