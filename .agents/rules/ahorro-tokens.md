# Reglas de Ahorro de Tokens

1. **Lectura parcial obligatoria**: Nunca leas archivos completos mayores a 150 líneas (especialmente `Geoportal.jsx`, `ReportePlanimetrico.jsx`, `ShapefileUploader.jsx`, `ShapefileAtlasModal.jsx`, `Users.jsx`, `PredioForm.jsx`). Localiza primero el bloque exacto con `Select-String` / `rg -n` y usa `read_file` con `StartLine` y `EndLine` (máximo 100 líneas por lectura).
2. **Carpetas ignoradas**: Nunca listes, busques ni leas dentro de `node_modules/`, `dist/`, `dev-dist/`, `scripts/`, `_backup_scripts/`.
3. **Salidas de terminal cortas**: Limita siempre la salida de comandos (`Select-Object -First 25`) y usa `--silent` o filtros cuando corresponda.
4. **Respuestas directas**: Sé conciso. Usa `edit_file` en bloques puntuales; nunca reescribas archivos grandes completos.
