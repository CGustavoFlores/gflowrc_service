'==============================================================================
' REEMPLAZO de las funciones de frmXMLRemitoCarnico.frm que usaban C:\WsRe
'
' Instrucciones:
'   1. Agregar ModGFlowRC.bas al proyecto VB6
'   2. Reemplazar en frmXMLRemitoCarnico.frm las funciones marcadas abajo
'   3. El resto del form queda igual (grid de destinos, etc.)
'==============================================================================


'==============================================================================
' REEMPLAZAR: GenerarXMLRemitoCarnico
' (antes generaba input.xml y ejecutaba VALIDAR.BAT)
'==============================================================================

Public Sub GenerarXMLRemitoCarnico(xNroAuxRemito As Long)
On Error GoTo PROCERROR

    ' Verificar servicio disponible
    If Not GFlowRC_Disponible() Then
        MsgBox "El servicio GFlowRC no está iniciado." & vbCrLf & vbCrLf & _
               "Abrí el Administrador de Servicios de Windows y verificá que" & vbCrLf & _
               "el servicio 'GFlowRC' esté en estado 'En ejecución'.", _
               vbCritical, "GFlowRC no disponible"
        Exit Sub
    End If
    
    ' Mostrar cursor de espera
    Me.MousePointer = 11
    
    ' Llamar al servicio
    Dim resultado As TResultadoRemito
    resultado = GFlowRC_GenerarRemito(xNroAuxRemito)
    
    Me.MousePointer = 0
    
    If Not resultado.Ok Then
        MsgBox "Error al generar el Remito Electrónico Cárnico:" & vbCrLf & vbCrLf & _
               resultado.MensajeError, vbCritical, "Error ARCA"
        ModVariables.XSEGENERORCOK = False
        Exit Sub
    End If
    
    ' Guardar CRE en la base de datos
    ModVariables.XSEGENERORCOK = True
    ModVariables.XNROCAERCEMITIDO = resultado.CRE
    
    ' Actualizar VTAREMITOS con el CRE correcto de ARCA
    ModVariables.sTrSQL = "UPDATE VTAREMITOS SET " & _
                          "CRE = '" & resultado.CRE & "', " & _
                          "NroInternoElectronico = " & ModVariables.xNroInternoRCarnico & " " & _
                          "WHERE NroAuxRemito = " & xNroAuxRemito
    ModSQL.AbrirRSRead2
    Set RsRead2 = Nothing
    
    ' Guardar en VTAREMITOELECTRONICO
    ModVariables.sTrSQL = "SELECT * FROM VTAREMITOELECTRONICO WHERE NROAUXREMITO = " & xNroAuxRemito
    ModSQL.AbrirRSOptimista4
    If RsOpt4.RecordCount = 0 Then
        RsOpt4.AddNew
        RsOpt4!NroAuxRemito = xNroAuxRemito
        RsOpt4!CodRemito    = resultado.CodRemito
        RsOpt4!CRE          = resultado.CRE
        RsOpt4!QRUrl        = resultado.QRUrl
        RsOpt4!QRPath       = resultado.QRPath
        RsOpt4!Estado       = resultado.Estado
        RsOpt4!YaExistia    = IIf(resultado.YaExistia, 1, 0)
        RsOpt4.Update
    Else
        ' Actualizar si ya existe (caso de reintento)
        RsOpt4!CodRemito    = resultado.CodRemito
        RsOpt4!CRE          = resultado.CRE
        RsOpt4!QRUrl        = resultado.QRUrl
        RsOpt4!QRPath       = resultado.QRPath
        RsOpt4!Estado       = resultado.Estado
        RsOpt4!YaExistia    = IIf(resultado.YaExistia, 1, 0)
        RsOpt4.Update
    End If
    RsOpt4.Close
    Set RsOpt4 = Nothing
    
    ' Mostrar resultado al operador
    Dim msgResultado As String
    msgResultado = "Estado: " & resultado.Estado & vbCrLf & _
                   "Código Remito: " & resultado.CodRemito & vbCrLf & _
                   "CRE: " & resultado.CRE
    
    If resultado.YaExistia Then
        msgResultado = "⚠️ REMITO YA EXISTENTE EN ARCA" & vbCrLf & vbCrLf & msgResultado
    End If
    
    MsgBox msgResultado, vbInformation, "Resultado Remito Electrónico Cárnico"
    
    Exit Sub
PROCERROR:
    Me.MousePointer = 0
    ModVariables.XSEGENERORCOK = False
    ModSQL.MensajeError "GenerarXMLRemitoCarnico"
End Sub


'==============================================================================
' REEMPLAZAR: cmdConsultarUltimoRemito_Click
' (antes generaba XML y ejecutaba VALIDAR.BAT)
'==============================================================================

Private Sub cmdConsultarUltimoRemito_Click()
On Error GoTo PROCERROR

    If Not GFlowRC_Disponible() Then
        MsgBox "El servicio GFlowRC no está disponible.", vbCritical, "Error"
        Exit Sub
    End If
    
    Me.MousePointer = 11
    Dim ultimo As TResultadoRemito
    ultimo = GFlowRC_ConsultarUltimo()
    Me.MousePointer = 0
    
    If Not ultimo.Ok Then
        MsgBox "Error al consultar: " & ultimo.MensajeError, vbCritical, "Error"
        Exit Sub
    End If
    
    If ultimo.CodRemito = "" Then
        MsgBox "No se encontró ningún remito emitido en ARCA para este punto de emisión.", _
               vbInformation, "Sin resultados"
    Else
        MsgBox "Último remito emitido en ARCA:" & vbCrLf & vbCrLf & _
               "Código Remito: " & ultimo.CodRemito & vbCrLf & _
               "CRE: " & ultimo.CRE & vbCrLf & _
               "Estado: " & ultimo.Estado, _
               vbInformation, "Último Remito"
    End If
    
    Exit Sub
PROCERROR:
    Me.MousePointer = 0
    ModSQL.MensajeError "cmdConsultarUltimoRemito_Click"
End Sub


'==============================================================================
' REEMPLAZAR: CmdBuscarEnAFIP_Click — sección xEmiteRemitoCarnico
' (antes usaba el objeto Fe del componente de terceros)
'==============================================================================

Private Sub CmdBuscarEnAFIP_GFlowRC()
On Error GoTo PROCERROR

    If Trim(TxtCuitCliente.Text) = "" Then
        MsgBox "Ingresá el CUIT del cliente.", vbExclamation, "Falta CUIT"
        Exit Sub
    End If
    
    If Not GFlowRC_Disponible() Then
        MsgBox "El servicio GFlowRC no está disponible.", vbCritical, "Error"
        Exit Sub
    End If
    
    Me.MousePointer = 11
    
    ' Llamar al endpoint /destinos
    Dim http As Object
    Set http = CreateObject("WinHttp.WinHttpRequest.5.1")
    http.Open "POST", "http://127.0.0.1:3001/destinos", False
    http.SetRequestHeader "Content-Type", "application/json"
    http.SetTimeouts 5000, 5000, 30000, 30000
    http.Send "{""cuitCliente"":""" & Trim(TxtCuitCliente.Text) & """}"
    
    Dim jsonResp As String
    jsonResp = http.ResponseText
    Set http = Nothing
    Me.MousePointer = 0
    
    ' Verificar ok
    If InStr(1, jsonResp, """ok"":true") = 0 Then
        Dim errMsg As String
        errMsg = GFlowRC_ExtraerCampo(jsonResp, "mensajeError")
        MsgBox "Error al obtener destinos: " & errMsg, vbCritical, "Error ARCA"
        Exit Sub
    End If
    
    ' Parsear destinos y cargar en el Grid
    ' Formato: "destinos":[{"codigo":"X","descripcion":"Y"},...]
    GRid.Rows = 1
    
    Dim posArray As Integer
    posArray = InStr(1, jsonResp, """destinos"":[")
    If posArray = 0 Then
        MsgBox "No se encontraron destinos para este cliente.", vbInformation, "Sin resultados"
        Exit Sub
    End If
    
    ' Parsear cada objeto del array
    Dim posItem As Integer
    posItem = InStr(posArray, jsonResp, "{")
    
    Do While posItem > 0
        Dim posFin As Integer
        posFin = InStr(posItem, jsonResp, "}")
        If posFin = 0 Then Exit Do
        
        Dim item As String
        item = Mid(jsonResp, posItem, posFin - posItem + 1)
        
        Dim codigo As String
        Dim descripcion As String
        codigo      = GFlowRC_ExtraerCampo(item, "codigo")
        descripcion = GFlowRC_ExtraerCampo(item, "descripcion")
        
        If codigo <> "" Then
            GRid.AddItem codigo & vbTab & descripcion
        End If
        
        ' Buscar siguiente item
        Dim posNext As Integer
        posNext = InStr(posFin, jsonResp, "{")
        ' Verificar que no salimos del array
        Dim posCierreArray As Integer
        posCierreArray = InStr(posArray, jsonResp, "]")
        If posNext = 0 Or posNext > posCierreArray Then Exit Do
        posItem = posNext
    Loop
    
    If GRid.Rows <= 1 Then
        MsgBox "No se encontraron destinos para este cliente.", vbInformation, "Sin resultados"
    Else
        MsgBox "Se encontraron " & (GRid.Rows - 1) & " destino(s). " & _
               "Seleccioná uno y presioná 'Grabar Destinos'.", _
               vbInformation, "Destinos obtenidos"
    End If
    
    Exit Sub
PROCERROR:
    Me.MousePointer = 0
    ModSQL.MensajeError "CmdBuscarEnAFIP_GFlowRC"
End Sub
