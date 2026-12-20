package io.github.ccameron_min.switchback;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Records GPS positions with the screen off, using Android's own location service rather than Google's.
 * Every position goes straight to a file, so nothing is lost if the page or the whole app is closed. The page reads the
 * file from wherever it got to (src/native.ts). Each line is: time, longitude, latitude, accuracy, altitude, speed.
 */
public class TrackService extends Service implements LocationListener {
    private static final String TAG = "Track", CHANNEL = "recording", ID = "id";
    private static final Object LOCK = new Object();
    static volatile boolean running;
    static volatile Runnable onFix;
    private PowerManager.WakeLock wake;
    private LocationManager gps;

    private static File file(Context c) { return new File(c.getFilesDir(), "track.csv"); }
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("track", MODE_PRIVATE); }

    /** Starts a recording, or carries on with one that was interrupted when the id is the same. */
    static void start(Context c, String id) {
        synchronized (LOCK) {
            if (!id.equals(prefs(c).getString(ID, ""))) {
                file(c).delete();
                prefs(c).edit().putString(ID, id).commit();
            }
        }
        c.startForegroundService(new Intent(c, TrackService.class));
    }

    static void stop(Context c) { c.stopService(new Intent(c, TrackService.class)); }

    /** Whole lines after a place in the file, at most about 1 MB at a time. */
    static String read(Context c, String id, long from) {
        synchronized (LOCK) {
            if (!id.equals(prefs(c).getString(ID, ""))) return "";
            try (RandomAccessFile f = new RandomAccessFile(file(c), "r")) {
                int n = (int) Math.min(f.length() - from, 1 << 20);
                if (n <= 0) return "";
                byte[] b = new byte[n];
                f.seek(from);
                f.readFully(b);
                String s = new String(b, StandardCharsets.US_ASCII);
                return s.substring(0, s.lastIndexOf('\n') + 1);
            } catch (IOException e) {
                return "";
            }
        }
    }

    @SuppressLint({ "MissingPermission", "WakelockTimeout" }) // a missing permission is caught below, and a day on the trail has no set length
    @Override public int onStartCommand(Intent i, int flags, int startId) {
        getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(CHANNEL, getString(R.string.recording_channel), NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_track).setOngoing(true)
            .setContentTitle(getString(R.string.recording_title)).setContentText(getString(R.string.recording_text))
            .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(1, n);
            if (gps == null) {
                gps = getSystemService(LocationManager.class);
                gps.requestLocationUpdates(LocationManager.GPS_PROVIDER, 2000, 0, this, getMainLooper());
                wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "switchback:track");
                wake.acquire();
            }
            running = true;
            return START_STICKY;
        } catch (RuntimeException e) {
            // No permission, no GPS, or Android restarted this while the app was closed. The file is kept, and the page carries on when it opens.
            Log.w(TAG, "Recording could not start", e);
            stopSelf();
            return START_NOT_STICKY;
        }
    }

    @Override public void onLocationChanged(Location l) {
        String line = String.format(Locale.ROOT, "%d,%.6f,%.6f,%.1f,%s,%s\n", l.getTime(), l.getLongitude(), l.getLatitude(),
            l.hasAccuracy() ? l.getAccuracy() : 999f,
            l.hasAltitude() ? String.format(Locale.ROOT, "%.1f", l.getAltitude()) : "",
            l.hasSpeed() ? String.format(Locale.ROOT, "%.2f", l.getSpeed()) : "");
        synchronized (LOCK) {
            try (RandomAccessFile f = new RandomAccessFile(file(this), "rw")) {
                long end = f.length();
                if (end > 0) { // finish a line that was cut short when the phone died
                    f.seek(end - 1);
                    if (f.read() != '\n') f.write('\n');
                }
                f.seek(f.length());
                f.write(line.getBytes(StandardCharsets.US_ASCII));
            } catch (IOException e) {
                Log.e(TAG, "Position not saved", e);
            }
        }
        Runnable r = onFix;
        if (r != null) r.run();
    }

    @Override public void onDestroy() {
        running = false;
        if (gps != null) gps.removeUpdates(this);
        if (wake != null && wake.isHeld()) wake.release();
        super.onDestroy();
    }

    @Override public void onProviderEnabled(String p) {}
    @Override public void onProviderDisabled(String p) {}
    @SuppressWarnings("deprecation") @Override public void onStatusChanged(String p, int s, Bundle b) {} // needed before Android 11
    @Override public IBinder onBind(Intent i) { return null; }
}
