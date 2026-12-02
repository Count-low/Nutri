export type DeliverResult = 'shared' | 'download' | 'cancelled';

/**
 * Remet le fichier de sauvegarde à l'utilisateur.
 * 1) Feuille de partage du système (iPhone : « Enregistrer dans Fichiers », AirDrop, Mail…) ;
 * 2) à défaut, téléchargement classique. Le téléchargement ne permet PAS de savoir si le fichier a bien été enregistré.
 */
export async function deliverFile(fileName: string, text: string): Promise<DeliverResult> {
  const file = new File([text], fileName, { type: 'application/json' });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: 'Sauvegarde Nutri-Local' });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      /* partage indisponible : repli sur le téléchargement */
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'download';
}
