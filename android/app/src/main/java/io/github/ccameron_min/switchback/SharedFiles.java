package io.github.ccameron_min.switchback;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;

/** Lets another app read one file the person chose to share or open. Nothing else in the app can be reached through it. */
public class SharedFiles extends ContentProvider {
    private static File folder(Context c) { return new File(c.getCacheDir(), "shared"); }

    static Uri put(Context c, String name, byte[] data) throws IOException {
        File dir = folder(c), f = new File(dir, name.replaceAll("[^\\w .()-]", "_"));
        File[] old = dir.listFiles();
        if (old != null) for (File o : old) if (System.currentTimeMillis() - o.lastModified() > 86400000L) o.delete();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("No folder for shared files");
        try (FileOutputStream out = new FileOutputStream(f)) { out.write(data); }
        return new Uri.Builder().scheme("content").authority(c.getPackageName() + ".files").appendPath(f.getName()).build();
    }

    private File file(Uri u) throws FileNotFoundException {
        String name = u.getLastPathSegment();
        if (name == null || name.contains("/") || name.contains("..")) throw new FileNotFoundException();
        File f = new File(folder(getContext()), name);
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException {
        // only the camera app gets to write, and only to the empty photo made for it
        if (!"r".equals(mode) && !String.valueOf(u.getLastPathSegment()).matches("photo-\\d+\\.jpg")) throw new FileNotFoundException("Read only");
        return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.parseMode(mode));
    }

    @Override public Cursor query(Uri u, String[] want, String s, String[] a, String o) {
        String[] cols = want != null ? want : new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
        MatrixCursor c = new MatrixCursor(cols, 1);
        try {
            File f = file(u);
            Object[] row = new Object[cols.length];
            for (int i = 0; i < cols.length; i++) row[i] = OpenableColumns.DISPLAY_NAME.equals(cols[i]) ? f.getName() : OpenableColumns.SIZE.equals(cols[i]) ? f.length() : null;
            c.addRow(row);
        } catch (FileNotFoundException e) { /* an empty answer */ }
        return c;
    }

    @Override public String getType(Uri u) {
        String n = String.valueOf(u.getLastPathSegment());
        return n.endsWith(".gpx") ? "application/gpx+xml" : n.endsWith(".pdf") ? "application/pdf" : n.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream";
    }

    @Override public boolean onCreate() { return true; }
    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
