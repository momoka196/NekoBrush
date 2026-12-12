package com.moss.studio.mobile;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;

/**
 * Writes a base64 image straight into the system MediaStore so that
 * Gallery / Photos apps see it immediately (no media scanner needed).
 */
@CapacitorPlugin(name = "SaveToGallery")
public class SaveToGalleryPlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) {
            call.reject("data is required");
            return;
        }
        int comma = data.indexOf(',');
        if (comma >= 0) {
            data = data.substring(comma + 1);
        }
        String album = sanitizeSegment(call.getString("album", "MOSS_Studio"), "MOSS_Studio");
        String defaultName = "MOSS_" + System.currentTimeMillis() + ".png";
        String filename = sanitizeSegment(call.getString("filename", defaultName), defaultName);
        String mimeType = call.getString("mimeType", "image/png");

        ContentResolver resolver = getContext().getContentResolver();
        Uri uri = null;
        boolean committed = false;
        try {
            byte[] bytes = Base64.decode(data, Base64.DEFAULT);
            String relPath = Environment.DIRECTORY_PICTURES + "/" + album;

            ContentValues values = new ContentValues();
            values.put("_display_name", filename);
            values.put("mime_type", mimeType);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.put("relative_path", relPath);
                values.put("is_pending", 1);
            }

            uri = resolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri == null) {
                call.reject("MediaStore insert returned null");
                return;
            }
            try (OutputStream os = resolver.openOutputStream(uri)) {
                if (os == null) {
                    cleanupPendingUri(resolver, uri);
                    call.reject("openOutputStream returned null");
                    return;
                }
                os.write(bytes);
                os.flush();
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues done = new ContentValues();
                done.put("is_pending", 0);
                resolver.update(uri, done, null, null);
            }
            committed = true;

            JSObject ret = new JSObject();
            ret.put("uri", uri.toString());
            ret.put("path", relPath + "/" + filename);
            ret.put("bytes", bytes.length);
            call.resolve(ret);
        } catch (Exception e) {
            if (!committed && uri != null) {
                cleanupPendingUri(resolver, uri);
            }
            call.reject("save failed: " + e.getMessage(), e);
        }
    }

    private static String sanitizeSegment(String raw, String fallback) {
        if (raw == null) return fallback;
        String cleaned = raw.trim()
                .replace("\\", "_")
                .replace("/", "_")
                .replace("..", "_")
                .replaceAll("[\\x00-\\x1F\\x7F:*?\"<>|]", "_");
        while (cleaned.startsWith(".")) {
            cleaned = cleaned.substring(1);
        }
        return cleaned.isEmpty() ? fallback : cleaned;
    }

    private static void cleanupPendingUri(ContentResolver resolver, Uri uri) {
        try {
            resolver.delete(uri, null, null);
        } catch (Exception ignored) {
            // Best-effort cleanup for uncommitted MediaStore entry
        }
    }
}
