program pcubes_export;

{$mode delphi}{$H+}

uses
  Interfaces,
  SysUtils, Classes, Math, Graphics,
  uPuzzle, uAxis, uLayer, uPart, uFace, uVector, uXmlReadWrite;

var
  FS: TFormatSettings;

function JsonEscape(const S: String): String;
var
  I: Integer;
  C: Char;
begin
  Result := '';
  for I := 1 to Length(S) do begin
    C := S[I];
    case C of
      '"': Result := Result + '\"';
      '\': Result := Result + '\\';
      #8:  Result := Result + '\b';
      #9:  Result := Result + '\t';
      #10: Result := Result + '\n';
      #12: Result := Result + '\f';
      #13: Result := Result + '\r';
    else
      if Ord(C) < 32 then
        Result := Result + '\u' + IntToHex(Ord(C), 4)
      else
        Result := Result + C;
    end;
  end;
end;

function FmtNum(V: Extended): String;
begin
  if IsNan(V) or IsInfinite(V) then
    Exit('0');
  if Abs(V) < 1e-9 then
    Exit('0');
  Result := FormatFloat('0.######', V, FS);
end;

function ColorToHex(C: TColor): String;
var
  RGB: LongInt;
  R, G, B: Byte;
begin
  RGB := ColorToRGB(C);
  R := RGB and $FF;
  G := (RGB shr 8) and $FF;
  B := (RGB shr 16) and $FF;
  Result := '#' + LowerCase(IntToHex(R, 2) + IntToHex(G, 2) + IntToHex(B, 2));
end;

function ExportPuzzleJson(const FilePath: String): String;
var
  Puzzle: TPuzzle;
  SB: TStringBuilder;
  i, j, k: Integer;
  Axis: TAxis;
  Layer: TLayer;
  Part: TPart;
  Face: TFace;
  V: TVector;
  Loaded: Boolean;
  FirstPart, FirstFace: Boolean;
begin
  Puzzle := TPuzzle.Create;
  SB := TStringBuilder.Create(32768);
  try
    try
      Puzzle.DisableAnimation;
      Puzzle.DisableUndoRecord;
      Loaded := TXmlReadWrite.PuzzleLoadFromXmlFile(Puzzle, FilePath);
      if (not Loaded) or (Puzzle.Parts.Count = 0) then begin
        Exit('{"ok":false,"error":"Failed to load or empty puzzle: ' + JsonEscape(FilePath) + '"}');
      end;

      SB.Append('{"ok":true,"name":"').Append(JsonEscape(Puzzle.Header.Name)).Append('"');
      SB.Append(',"menu":"').Append(JsonEscape(Puzzle.Header.MenuString)).Append('"');
      SB.Append(',"inventor":"').Append(JsonEscape(Puzzle.Header.Inventor)).Append('"');
      SB.Append(',"checkSolvedProc":').Append(IntToStr(Ord(Puzzle.CheckSolvedProc)));

      // Axes
      SB.Append(',"axes":[');
      for i := 0 to Puzzle.Axes.Count - 1 do begin
        if i > 0 then SB.Append(',');
        Axis := Puzzle.Axes[i];
        SB.Append('{"base":[').Append(FmtNum(Axis.BaseVector.x)).Append(',').Append(FmtNum(Axis.BaseVector.y)).Append(',').Append(FmtNum(Axis.BaseVector.z)).Append(']');
        SB.Append(',"norm":[').Append(FmtNum(Axis.NormVector.x)).Append(',').Append(FmtNum(Axis.NormVector.y)).Append(',').Append(FmtNum(Axis.NormVector.z)).Append(']');
        SB.Append(',"enabled":');
        if Axis.Enabled then SB.Append('true') else SB.Append('false');
        SB.Append(',"turnAxesWithLayer":').Append(IntToStr(Axis.TurnAxesWithLayer));
        SB.Append(',"turnAxesWithPartNo":').Append(IntToStr(Axis.TurnAxesWithPartNo));

        // Connected layers
        SB.Append(',"connected":[');
        for j := 0 to High(Axis.ConnectedLayers) do begin
          if j > 0 then SB.Append(',');
          SB.Append('[');
          for k := 0 to High(Axis.ConnectedLayers[j]) do begin
            if k > 0 then SB.Append(',');
            SB.Append(IntToStr(Axis.ConnectedLayers[j][k]));
          end;
          SB.Append(']');
        end;
        SB.Append(']');

        // Layers
        SB.Append(',"layers":[');
        for j := 0 to Axis.Layers.Count - 1 do begin
          if j > 0 then SB.Append(',');
          Layer := Axis.Layers[j];
          SB.Append('{"from":').Append(FmtNum(Layer.DistanceFrom));
          SB.Append(',"to":').Append(FmtNum(Layer.DistanceTo));
          SB.Append(',"fixed":');
          if Layer.Fixed then SB.Append('true') else SB.Append('false');
          SB.Append(',"angle":').Append(FmtNum(Layer.Angle));
          SB.Append(',"minAngle":').Append(FmtNum(Layer.MinAngle));
          SB.Append(',"maxAngle":').Append(FmtNum(Layer.MaxAngle));
          SB.Append(',"angles":[');
          for k := 0 to High(Layer.AvailableAngles) do begin
            if k > 0 then SB.Append(',');
            SB.Append(FmtNum(Layer.AvailableAngles[k]));
          end;
          SB.Append(']}');
        end;
        SB.Append(']}');
      end;
      SB.Append(']');

      // Parts
      SB.Append(',"parts":[');
      FirstPart := True;
      for i := 0 to Puzzle.Parts.Count - 1 do begin
        Part := Puzzle.Parts[i];
        if not Part.Visible then Continue;
        if (Part.Vertices.Count = 0) or (Part.Faces.Count = 0) then Continue;
        if not FirstPart then SB.Append(',');
        FirstPart := False;

        SB.Append('{"id":').Append(IntToStr(i)).Append(',"v":[');
        for j := 0 to Part.Vertices.Count - 1 do begin
          if j > 0 then SB.Append(',');
          V := Part.Vertices[j];
          SB.Append(FmtNum(V.x)).Append(',').Append(FmtNum(V.y)).Append(',').Append(FmtNum(V.z));
        end;
        SB.Append('],"f":[');
        FirstFace := True;
        for j := 0 to Part.Faces.Count - 1 do begin
          Face := Part.Faces[j];
          if Face.GetVertexCount < 3 then Continue;
          if not FirstFace then SB.Append(',');
          FirstFace := False;
          SB.Append('{"i":[');
          for k := 0 to Face.GetVertexCount - 1 do begin
            if k > 0 then SB.Append(',');
            SB.Append(IntToStr(Face.GetVertexIndex(k)));
          end;
          SB.Append('],"c":');
          if Face.IsColored then
            SB.Append('"').Append(ColorToHex(Face.Color)).Append('"')
          else
            SB.Append('null');
          SB.Append('}');
        end;
        SB.Append(']}');
      end;
      SB.Append(']}');

      Result := SB.ToString;
    except
      on E: Exception do
        Result := '{"ok":false,"error":"' + JsonEscape(E.ClassName + ': ' + E.Message) + '"}';
    end;
  finally
    SB.Free;
    Puzzle.Free;
  end;
end;

var
  Line: String;
begin
  FS := DefaultFormatSettings;
  FS.DecimalSeparator := '.';

  if (ParamCount >= 1) and (ParamStr(1) = '--worker') then begin
    while not EOF(Input) do begin
      ReadLn(Input, Line);
      Line := Trim(Line);
      if Line = '' then Continue;
      if Line = '__QUIT__' then Break;
      WriteLn(Output, ExportPuzzleJson(Line));
      Flush(Output);
    end;
  end else if ParamCount >= 1 then begin
    WriteLn(Output, ExportPuzzleJson(ParamStr(1)));
    Flush(Output);
  end else begin
    WriteLn(ErrOutput, 'Usage: pcubes_export <relative_xml_path> | --worker');
    Halt(1);
  end;
end.
