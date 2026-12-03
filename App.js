import React, { useEffect, useRef, useState } from 'react';
import {
  AppState, Image, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet,
  Text, TextInput, View,
} from 'react-native';
import * as Crypto from 'expo-crypto';
import * as ImagePicker from 'expo-image-picker';
import { openDatabaseAsync } from 'expo-sqlite';
import { maxPhotoBytes, severities, surfaces } from './protocol.mjs';
import { initialize, observations, resolve, stage, sync } from './storage.mjs';

const endpoint = (process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:8056').replace(/\/$/, '');
const empty = { title: '', details: '', surface: 'Boardwalk', severity: 'Routine', photo: null };
async function requestWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const labels = { pending: 'Waiting to sync', sent: 'Synced', conflict: 'Needs a decision' };

function Button({ children, onPress, small = false, outline = false, disabled = false }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, outline && styles.outline, small && styles.small,
      (pressed || disabled) && { opacity: .65 }]}>
    <Text style={[styles.buttonText, outline && styles.outlineText]}>{children}</Text>
  </Pressable>;
}

function Options({ values, selected, choose, label }) {
  return <View accessibilityLabel={label} style={styles.wrap}>
    {values.map(value => <Pressable key={value} accessibilityRole="radio"
      accessibilityState={{ checked: selected === value }}
      onPress={() => choose(value)} style={[styles.chip, selected === value && styles.selected]}>
      <Text style={styles.chipText}>{value}</Text>
    </Pressable>)}
  </View>;
}

function Photo({ bytes }) {
  return bytes ? <Image accessible accessibilityLabel="Attached trail photo"
    source={{ uri: 'data:image/jpeg;base64,' + bytes }} style={styles.photo} /> : null;
}

export default function App() {
  const [rows, setRows] = useState([]);
  const [db, setDb] = useState(null);
  const [draft, setDraft] = useState(null);
  const [message, setMessage] = useState('Opening device storage…');
  const [busy, setBusy] = useState(false);
  const syncing = useRef(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const database = await openDatabaseAsync('trailrelay-v1.db');
      await initialize(database);
      const local = await observations(database);
      if (mounted) {
        setRows(local);
        setDb(database);
        setMessage('');
      }
    })().catch(error => { if (mounted) setMessage(error.message); });
    return () => { mounted = false; };
  }, []);

  async function refresh() { setRows(await observations(db)); }

  async function synchronize(quiet = false) {
    if (!db || syncing.current) return;
    syncing.current = true;
    if (!quiet) setBusy(true);
    try {
      const result = await sync(db, endpoint, requestWithTimeout);
      await refresh();
      if (result.conflicts || result.sent || !quiet) {
        setMessage(result.conflicts ? 'A shared observation needs a decision.' :
          result.sent ? 'Saved observations synced.' : 'Observations are up to date.');
      }
    } catch {
      if (!quiet) setMessage('Sync couldn’t finish. Saved observations are still on this device.');
    } finally {
      syncing.current = false;
      if (!quiet) setBusy(false);
    }
  }

  useEffect(() => {
    if (!db) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void synchronize(true);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void synchronize(true);
    }, 15000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [db]);

  async function save() {
    try {
      await stage(db, draft.id, Crypto.randomUUID(), draft.value);
      await refresh();
      setDraft(null);
      setMessage('Saved on this device.');
    } catch (error) { setMessage(error.message); }
  }

  async function decide(item, keepMine) {
    try {
      await resolve(db, item.id, Crypto.randomUUID(), keepMine);
      await refresh();
      setMessage(keepMine ? 'Your version is queued to sync.' : 'Shared version saved on this device.');
    } catch (error) { setMessage(error.message); }
  }

  function change(field, value) {
    setDraft(previous => previous && ({ ...previous, value: { ...previous.value, [field]: value } }));
  }

  async function pickPhoto(useCamera = false) {
    try {
      if (useCamera) {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) return setMessage('Camera access is off. You can attach a photo from your library.');
      }
      const options = { mediaTypes: ['images'], quality: .48, base64: true };
      const result = useCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (result.canceled) return;
      const bytes = result.assets[0].base64;
      if (!bytes || !bytes.startsWith('/9j/') || bytes.length > Math.ceil(maxPhotoBytes / 3) * 4) {
        return setMessage('Choose a JPEG photo no larger than 2 MiB.');
      }
      change('photo', bytes);
      setMessage('');
    } catch (error) { setMessage(error.message); }
  }

  return <SafeAreaView style={styles.root}>
    <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
      <View style={styles.hero}>
        <Text style={styles.brand}>TrailRelay</Text>
        <Text accessibilityRole="header" style={styles.title}>{draft ? 'Trail observation' : 'Field log'}</Text>
        <Text style={styles.hint}>{draft ? 'Save notes and a photo on this device.' :
          (rows.length ? rows.filter(row => row.state === 'pending').length + ' waiting to sync' :
            'Record trail conditions, even without a connection.')}</Text>
        {!draft && <View style={styles.wrap}>
          <Button disabled={!db} onPress={() => {
            setMessage(''); setDraft({ id: Crypto.randomUUID(), value: empty });
          }}>New observation</Button>
          <Button outline disabled={!db || busy} onPress={() => synchronize()}>
            {busy ? 'Syncing…' : 'Sync now'}
          </Button>
        </View>}
        {!!message && <Text accessibilityLiveRegion="polite" accessibilityRole="text" style={styles.status}>{message}</Text>}
      </View>
      {draft ? <View style={styles.card}>
        <Text style={styles.label}>Title</Text>
        <TextInput accessibilityLabel="Title" style={styles.input} value={draft.value.title}
          placeholder="Boardwalk plank near the inlet" maxLength={100} onChangeText={text => change('title', text)} />
        <Text style={styles.label}>Surface</Text>
        <Options label="Surface" values={surfaces} selected={draft.value.surface}
          choose={value => change('surface', value)} />
        <Text style={styles.label}>Severity</Text>
        <Options label="Severity" values={severities} selected={draft.value.severity}
          choose={value => change('severity', value)} />
        <Text style={styles.label}>Field notes</Text>
        <TextInput accessibilityLabel="Field notes" style={[styles.input, { minHeight: 92 }]} multiline
          value={draft.value.details} maxLength={2000} onChangeText={text => change('details', text)} />
        <Photo bytes={draft.value.photo} />
        <View style={styles.wrap}>
          <Button small outline onPress={() => pickPhoto()}>{draft.value.photo ? 'Change photo' : 'Attach photo'}</Button>
          {Platform.OS !== "web" && <Button small outline onPress={() => pickPhoto(true)}>Take photo</Button>}
          {draft.value.photo && <Button small outline onPress={() => change('photo', null)}>Remove photo</Button>}
        </View>
        <View style={styles.wrap}>
          <Button onPress={save}>Save to device</Button>
          <Button outline onPress={() => { setDraft(null); setMessage(''); }}>Cancel</Button>
        </View>
      </View> : rows.map(item => <View key={item.id} style={styles.card}>
        <Text accessibilityRole="header" style={styles.cardTitle}>{item.payload.title}</Text>
        <Text style={styles.meta}>{item.payload.surface} · {item.payload.severity} · {labels[item.state]}</Text>
        {!!item.payload.details && <Text style={styles.text}>{item.payload.details}</Text>}
        <Photo bytes={item.payload.photo} />
        {item.state === 'conflict' ? <>
          <View style={styles.conflict}>
            <Text style={styles.label}>Shared version {item.remote.version}</Text>
            <Text style={styles.text}>{item.remote.payload.title} · {item.remote.payload.severity}</Text>
            <Text style={styles.text}>{item.remote.payload.details || 'No field notes'}</Text>
            <Photo bytes={item.remote.payload.photo} />
          </View>
          <View style={styles.wrap}>
            <Button small onPress={() => decide(item, true)}>Keep mine</Button>
            <Button small outline onPress={() => decide(item, false)}>Use shared version</Button>
          </View>
        </> : <View>
          <Button small outline onPress={() => { setMessage(''); setDraft({ id: item.id, value: item.payload }); }}>
            Edit observation
          </Button>
        </View>}
      </View>)}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#edf2ec' },
  screen: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: 20, gap: 14 },
  hero: { backgroundColor: '#183b32', borderRadius: 20, padding: 20, gap: 10 },
  brand: { color: '#d3e6bb', fontWeight: '700', fontSize: 14 },
  title: { color: '#ffffff', fontSize: 32, fontWeight: '800' },
  hint: { color: '#e0eae3', fontSize: 15, lineHeight: 21 },
  status: { color: '#fff0b8', fontSize: 14 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { alignSelf: 'flex-start', backgroundColor: '#d6e9af', paddingHorizontal: 15,
    paddingVertical: 12, minHeight: 44, borderRadius: 10, justifyContent: 'center' },
  small: { paddingVertical: 8 },
  buttonText: { color: '#17352b', fontWeight: '700', fontSize: 14 },
  outline: { backgroundColor: '#e7eee9', borderWidth: 1, borderColor: '#aabfb1' },
  outlineText: { color: '#193d30' },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 20, gap: 10, borderWidth: 1, borderColor: '#d7e4da' },
  cardTitle: { color: '#19382c', fontWeight: '800', fontSize: 21 },
  label: { color: '#19382c', fontWeight: '700', fontSize: 16 },
  meta: { color: '#425f52', fontSize: 13, fontWeight: '600' },
  text: { color: '#253e33', fontSize: 15, lineHeight: 22 },
  input: { borderWidth: 1, borderColor: '#8da898', borderRadius: 10, padding: 10,
    color: '#19382c', minHeight: 44, fontSize: 16 },
  chip: { borderRadius: 20, borderColor: '#aabfb1', borderWidth: 1,
    paddingHorizontal: 12, minHeight: 44, justifyContent: 'center' },
  selected: { backgroundColor: '#d6e9af', borderColor: '#4f6d42' },
  chipText: { color: '#243e32', fontWeight: '600', fontSize: 14 },
  photo: { width: '100%', height: 175, backgroundColor: '#e8eee9', borderRadius: 8, resizeMode: 'cover' },
  conflict: { backgroundColor: '#fff3d3', borderRadius: 10, padding: 12, gap: 8 },
});
