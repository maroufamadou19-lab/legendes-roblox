# Légendes Roblox

Projet de préproduction d'une série animée 3D cinématique, avec personnages humanoïdes, animation et narration en français.

## Objectif immédiat

Valider un premier pipeline cloud gratuit avec **Ara 3D** et **GitHub Actions**. Le workflow manuel génère un personnage 3D de référence et conserve le fichier GLB comme artefact téléchargeable pendant 7 jours.

## Lancer le test

1. Ouvrir l'onglet **Actions** du dépôt.
2. Sélectionner **Ara 3D - génération de personnage**.
3. Cliquer sur **Run workflow**.
4. Choisir le niveau de détail, puis lancer.
5. Ouvrir l'exécution terminée et télécharger l'artefact `legendes-roblox-personnage-3d`.

Le premier lancement peut être plus long, car Ara 3D doit récupérer ses données de personnage.

## Fichiers du projet

- `production/characters.json` : bible visuelle et profils des personnages.
- `production/pilot-outline.md` : découpage narratif de l'épisode pilote.
- `.github/workflows/ara3d-check.yml` : génération cloud de validation.

## Limites actuelles

Ce premier workflow valide la génération d'un modèle 3D GLB. Il ne produit pas encore un épisode MP4 complet, les voix françaises, le montage final ou une animation cinématique personnalisée de 8 à 10 minutes. Ces étapes ne seront considérées comme opérationnelles qu'après des tests réels.

## Contraintes

- Budget cible : 0 €.
- Aucun abonnement ou crédit payant.
- Aucun service payant ou limité par des crédits ne doit être ajouté.
- Aucune vidéo ne doit être publiée sans approbation explicite de l'utilisateur.
