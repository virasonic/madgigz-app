package es.aurasonic.madgigz.instagramstories;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

/**
 * "Post to Instagram Stories" for the poster wall (#228). Instagram's Android
 * hand-off is an explicit intent, com.instagram.share.ADD_TO_STORY, carrying a
 * content:// URI of the background image plus the Meta app id as the
 * `source_application` extra. The image sits in the app's cache (written there
 * by @capacitor/filesystem), which the app's FileProvider already exposes via
 * the cache-path entry in res/xml/file_paths.xml. Seeing Instagram at all on
 * Android 11+ needs a <queries> entry for com.instagram.android in the app
 * manifest - without it both checks below report "not installed".
 */
@CapacitorPlugin(name = "InstagramStories")
public class InstagramStoriesPlugin extends Plugin {

    private static final String INSTAGRAM_PACKAGE = "com.instagram.android";
    private static final String ADD_TO_STORY = "com.instagram.share.ADD_TO_STORY";

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("value", isInstagramInstalled());
        call.resolve(result);
    }

    @PluginMethod
    public void shareToStory(PluginCall call) {
        String path = call.getString("path");
        String appId = call.getString("sourceApplication");
        if (path == null || path.isEmpty()) {
            call.reject("Must provide the path of the image to share", "INVALID");
            return;
        }
        if (appId == null || appId.isEmpty()) {
            call.reject("Must provide the Meta app id as sourceApplication", "INVALID");
            return;
        }
        if (!isInstagramInstalled()) {
            call.reject("Instagram is not installed", "UNAVAILABLE");
            return;
        }

        Context context = getContext();
        Uri fileUri = Uri.parse(path);
        String filePath = fileUri.getPath();
        File file = filePath == null ? null : new File(filePath);
        if (file == null || !file.exists()) {
            call.reject("Couldn't read the image at " + path, "INVALID");
            return;
        }

        Uri contentUri;
        try {
            contentUri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
        } catch (IllegalArgumentException e) {
            call.reject("The image is outside the FileProvider's paths", "INVALID", e);
            return;
        }

        Intent intent = new Intent(ADD_TO_STORY);
        intent.setPackage(INSTAGRAM_PACKAGE);
        intent.putExtra("source_application", appId);
        intent.setDataAndType(contentUri, "image/jpeg");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        context.grantUriPermission(INSTAGRAM_PACKAGE, contentUri, Intent.FLAG_GRANT_READ_URI_PERMISSION);

        Activity activity = getActivity();
        if (activity == null || activity.getPackageManager().resolveActivity(intent, 0) == null) {
            call.reject("Instagram can't take a story from this app", "UNAVAILABLE");
            return;
        }
        try {
            // Instagram never reports back whether the story was posted, so
            // "handed over" is the strongest outcome there is - same as iOS.
            activity.startActivity(intent);
            JSObject result = new JSObject();
            result.put("value", true);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Couldn't open Instagram", "FAILED", e);
        }
    }

    private boolean isInstagramInstalled() {
        try {
            getContext().getPackageManager().getPackageInfo(INSTAGRAM_PACKAGE, 0);
            return true;
        } catch (PackageManager.NameNotFoundException e) {
            return false;
        }
    }
}
