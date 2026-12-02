# Nutri-Local

Application web progressive de suivi nutritionnel et physique. Les données utilisateur sont stockées localement sur l'appareil : aucun compte, aucune synchronisation et aucune base de données centrale.

## État actuel

Première étape technique : socle PWA, stockage local IndexedDB, test d'enregistrement automatique et sauvegarde/restauration JSON. L'interface actuelle est un écran technique « Données & sauvegarde », pas encore le journal alimentaire final.

Site prévu : https://count-low.github.io/Nutri/

## Développement

Node.js 22 ou supérieur.

```bash
npm install
npm run dev
npm run build
```
