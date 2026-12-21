import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { bytesToBase64 } from '@/lib/export/xlsxWorkbook';

export async function downloadMoneyExcel(filename: string, bytes: Uint8Array, dialogTitle: string): Promise<void> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const copy = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(copy).set(bytes);
    const blob = new Blob([copy], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
    return;
  }

  const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDir || !(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available');
  }
  const path = `${baseDir}${filename}`;
  await FileSystem.writeAsStringAsync(path, bytesToBase64(bytes), {
    encoding: FileSystem.EncodingType.Base64,
  });
  await Sharing.shareAsync(path, {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    dialogTitle,
    UTI: 'org.openxmlformats.spreadsheetml.sheet',
  });
}
