@echo off
echo ============================================
echo   GFlowRC - Instalacion del Servicio
echo ============================================
echo.

:: Verificar si se ejecuta como Administrador
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo ERROR: Este script debe ejecutarse como Administrador.
    echo Hace clic derecho sobre INSTALAR.bat y elegir "Ejecutar como administrador"
    pause
    exit /b 1
)

:: Verificar Node.js
node --version >nul 2>&1
if %errorLevel% neq 0 (
    echo ERROR: Node.js no esta instalado.
    echo.
    echo Descargar desde: https://nodejs.org/  (version LTS recomendada)
    echo Instalar y volver a ejecutar este script.
    pause
    exit /b 1
)

echo Node.js encontrado:
node --version
echo.

:: Crear carpeta C:\_GflowRC si no existe
if not exist "C:\_GflowRC" (
    echo Creando carpeta C:\_GflowRC...
    mkdir "C:\_GflowRC"
)
if not exist "C:\_GflowRC\logs" (
    mkdir "C:\_GflowRC\logs"
)

:: Copiar archivos del servicio
echo Copiando archivos del servicio...
xcopy /E /I /Y "%~dp0*" "C:\_GflowRC\"

:: Instalar dependencias Node
echo.
echo Instalando dependencias (puede tardar unos minutos)...
cd /d "C:\_GflowRC"
call npm install --production

:: Verificar config.json
if not exist "C:\_GflowRC\config.json" (
    echo.
    echo ATENCION: No se encontro config.json
    echo Copiando config.example.json como config.json...
    copy "C:\_GflowRC\config.example.json" "C:\_GflowRC\config.json"
    echo.
    echo *** IMPORTANTE: Editar C:\_GflowRC\config.json antes de continuar ***
    echo     - Ingresar el CUIT de la empresa
    echo     - Ingresar la ruta del certificado .pfx
    echo     - Ingresar la clave del certificado
    echo     - Verificar el punto de emision
    echo.
    notepad "C:\_GflowRC\config.json"
    pause
)

:: Registrar como servicio de Windows
echo.
echo Registrando como servicio de Windows...
node scripts\install-windows-service.js

echo.
echo ============================================
echo   Instalacion completada
echo ============================================
echo.
echo Para verificar que el servicio funciona, abrir en el navegador:
echo   http://127.0.0.1:3001/health
echo.
echo Los logs se guardan en: C:\_GflowRC\logs\
echo.
pause
