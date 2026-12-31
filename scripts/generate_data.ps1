$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
$dataDir = Join-Path $projectRoot "data"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

# Deterministic seed so the dataset is reproducible
$rng = [System.Random]::new(20250419)

function Next-Normal {
    param([double]$Mean = 0, [double]$StdDev = 1)
    $u1 = 1.0 - $rng.NextDouble()
    $u2 = 1.0 - $rng.NextDouble()
    $z = [Math]::Sqrt(-2.0 * [Math]::Log($u1)) * [Math]::Cos(2.0 * [Math]::PI * $u2)
    return $Mean + $StdDev * $z
}

function Clamp {
    param([double]$Val, [double]$Min, [double]$Max)
    if ($Val -lt $Min) { return $Min }
    if ($Val -gt $Max) { return $Max }
    return $Val
}

function Pick-Weighted {
    param([array]$Items, [array]$Weights)
    $total = 0.0
    foreach ($w in $Weights) { $total += $w }
    $r = $rng.NextDouble() * $total
    $acc = 0.0
    for ($i = 0; $i -lt $Items.Count; $i++) {
        $acc += $Weights[$i]
        if ($r -le $acc) { return $Items[$i] }
    }
    return $Items[$Items.Count - 1]
}

$departments = @(
    @{ Name = "Cardiology";        Weight = 16; BaseCost = 1450; AgeMean = 59; AgeSD = 13; SevBoost = 1.1; MedMult = 1.35; ReadmitBoost = 0.07 },
    @{ Name = "General Medicine";  Weight = 18; BaseCost = 880;  AgeMean = 49; AgeSD = 16; SevBoost = 0.0; MedMult = 0.90; ReadmitBoost = 0.02 },
    @{ Name = "Orthopedics";       Weight = 13; BaseCost = 1320; AgeMean = 47; AgeSD = 17; SevBoost = 0.2; MedMult = 1.05; ReadmitBoost = -0.02 },
    @{ Name = "Pulmonology";       Weight = 12; BaseCost = 1180; AgeMean = 56; AgeSD = 14; SevBoost = 0.8; MedMult = 1.20; ReadmitBoost = 0.08 },
    @{ Name = "Neurology";         Weight = 11; BaseCost = 1580; AgeMean = 54; AgeSD = 15; SevBoost = 1.0; MedMult = 1.25; ReadmitBoost = 0.05 },
    @{ Name = "Pediatrics";        Weight = 10; BaseCost = 760;  AgeMean = 9;  AgeSD = 5;  SevBoost = -0.3; MedMult = 0.72; ReadmitBoost = -0.05 },
    @{ Name = "Oncology";          Weight = 10; BaseCost = 1950; AgeMean = 60; AgeSD = 12; SevBoost = 1.5; MedMult = 1.85; ReadmitBoost = 0.11 },
    @{ Name = "Emergency Care";    Weight = 10; BaseCost = 1120; AgeMean = 41; AgeSD = 18; SevBoost = 0.9; MedMult = 1.00; ReadmitBoost = 0.01 }
)

$cities = @(
    @{ Name = "Lahore";      Region = "Punjab";      Weight = 15; CostMult = 1.05 },
    @{ Name = "Karachi";     Region = "Sindh";       Weight = 16; CostMult = 1.12 },
    @{ Name = "Islamabad";   Region = "ICT";         Weight = 11; CostMult = 1.22 },
    @{ Name = "Rawalpindi";  Region = "Punjab";      Weight = 9;  CostMult = 0.98 },
    @{ Name = "Faisalabad";  Region = "Punjab";      Weight = 8;  CostMult = 0.92 },
    @{ Name = "Multan";      Region = "Punjab";      Weight = 7;  CostMult = 0.89 },
    @{ Name = "Peshawar";    Region = "KP";          Weight = 7;  CostMult = 0.91 },
    @{ Name = "Quetta";      Region = "Balochistan"; Weight = 5;  CostMult = 0.87 },
    @{ Name = "Sialkot";     Region = "Punjab";      Weight = 5;  CostMult = 0.95 },
    @{ Name = "Gujranwala";  Region = "Punjab";      Weight = 5;  CostMult = 0.90 },
    @{ Name = "Hyderabad";   Region = "Sindh";       Weight = 5;  CostMult = 0.88 },
    @{ Name = "Abbottabad";  Region = "KP";          Weight = 4;  CostMult = 0.93 },
    @{ Name = "Bahawalpur";  Region = "Punjab";      Weight = 3;  CostMult = 0.86 }
)

$admissionTypes = @("Emergency", "Urgent", "Elective", "Transfer")
$admissionWeights = @(34, 24, 30, 12)

$insuranceTypes = @("Private", "Corporate", "Government", "Self-Pay", "Health Card")
$insuranceWeights = @(28, 22, 18, 19, 13)

$genders = @("Male", "Female", "Other")
$genderWeights = @(49, 49, 2)

# Seasonal monthly weights (Jan-Dec 2025) - peaks in winter/monsoon
$monthWeights = @(58, 52, 48, 44, 46, 55, 64, 61, 49, 43, 47, 53)
$monthDays = @(31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
$monthNames = @("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

$deptNames = $departments | ForEach-Object { $_.Name }
$deptW = $departments | ForEach-Object { $_.Weight }
$cityNames = $cities | ForEach-Object { $_.Name }
$cityW = $cities | ForEach-Object { $_.Weight }

$deptMap = @{}
foreach ($d in $departments) { $deptMap[$d.Name] = $d }
$cityMap = @{}
foreach ($c in $cities) { $cityMap[$c.Name] = $c }

$cleanCount = 620
$cleanRows = [System.Collections.Generic.List[object]]::new()

for ($i = 1; $i -le $cleanCount; $i++) {
    $patientId = "PT-{0:D4}" -f $i
    $deptName = Pick-Weighted $deptNames $deptW
    $dept = $deptMap[$deptName]

    $cityName = Pick-Weighted $cityNames $cityW
    $city = $cityMap[$cityName]

    # Admission type slightly depends on department
    if ($deptName -eq "Emergency Care") {
        $admType = Pick-Weighted $admissionTypes @(68, 20, 4, 8)
    } elseif ($deptName -eq "Oncology") {
        $admType = Pick-Weighted $admissionTypes @(18, 28, 42, 12)
    } else {
        $admType = Pick-Weighted $admissionTypes $admissionWeights
    }

    $insType = Pick-Weighted $insuranceTypes $insuranceWeights
    $gender = Pick-Weighted $genders $genderWeights

    $mIdx = Pick-Weighted @(0..11) $monthWeights
    $monthNum = $mIdx + 1
    $dayNum = $rng.Next(1, $monthDays[$mIdx] + 1)
    $admDate = "2025-{0:D2}-{1:D2}" -f $monthNum, $dayNum
    $monthLabel = $monthNames[$mIdx]

    # Age
    $rawAge = Next-Normal $dept.AgeMean $dept.AgeSD
    if ($deptName -eq "Pediatrics") {
        $age = [int][Math]::Round((Clamp $rawAge 1 17))
    } else {
        $age = [int][Math]::Round((Clamp $rawAge 18 89))
    }

    # Admission severity base
    $admSev = switch ($admType) {
        "Emergency" { 6.2 }
        "Transfer"  { 6.0 }
        "Urgent"    { 4.9 }
        "Elective"  { 3.1 }
    }
    $severity = Clamp ($admSev + $dept.SevBoost + (($age - 45) * 0.025) + (Next-Normal 0 1.25)) 1.0 10.0
    $severity = [Math]::Round($severity, 1)

    # Length of stay (days) - strongly linked to severity and age
    $losRaw = 1.0 + ($severity * 1.45) + ([Math]::Max(0, $age - 40) * 0.06) + (Next-Normal 0 2.0)
    $los = [int][Math]::Round((Clamp $losRaw 1 28))

    # Lab tests count
    $labRaw = 2.0 + ($los * 0.95) + ($severity * 0.95) + (Next-Normal 0 2.2)
    $labTests = [int][Math]::Round((Clamp $labRaw 1 36))

    # Medication cost ($)
    $medRaw = (180 + ($los * 215) + ($severity * 165) + (Next-Normal 0 280)) * $dept.MedMult
    $medCost = [Math]::Round((Clamp $medRaw 120 12500), 2)

    # Total billing ($)
    $billRaw = (($dept.BaseCost * $los) + $medCost + ($labTests * 85) + (Next-Normal 0 950)) * $city.CostMult
    $totalBilling = [Math]::Round((Clamp $billRaw 950 75000), 2)

    # BMI
    if ($deptName -eq "Pediatrics") {
        $bmi = [Math]::Round((Clamp (Next-Normal 18.5 3.1) 13.0 29.0), 1)
    } else {
        $bmi = [Math]::Round((Clamp (Next-Normal 26.8 4.9) 16.5 43.5), 1)
    }

    # Systolic BP correlated with age, BMI, and severity
    $bpRaw = 96 + ($age * 0.42) + (($bmi - 22) * 1.35) + ($severity * 1.55) + (Next-Normal 0 9.5)
    $systolicBp = [int][Math]::Round((Clamp $bpRaw 88 192))

    # Heart rate correlated with severity & admission type
    $hrRaw = 66 + ($severity * 4.1) + ($(if ($admType -eq "Emergency") { 7 } else { 0 })) + (Next-Normal 0 8.5)
    $heartRate = [int][Math]::Round((Clamp $hrRaw 52 142))

    # Insurance coverage %
    $covRaw = switch ($insType) {
        "Self-Pay"    { 0 }
        "Corporate"   { Clamp (Next-Normal 82 6) 65 95 }
        "Private"     { Clamp (Next-Normal 74 8) 50 92 }
        "Government"  { Clamp (Next-Normal 68 9) 45 88 }
        "Health Card" { Clamp (Next-Normal 85 6) 70 98 }
    }
    $coveragePct = [Math]::Round($covRaw, 1)

    # Outcome probability based on severity & department
    $readmitChance = Clamp (0.14 + ($severity - 5.0) * 0.025 + $dept.ReadmitBoost) 0.05 0.36
    $criticalChance = Clamp (0.04 + ($severity - 5.5) * 0.022) 0.02 0.16
    $transferChance = Clamp (0.06 + ($(if ($admType -eq "Transfer") { 0.06 } else { 0 }))) 0.04 0.14
    $rem = 1.0 - $readmitChance - $criticalChance - $transferChance
    $recoveredChance = $rem * 0.58
    $improvedChance = $rem * 0.42

    $outcome = Pick-Weighted @("Recovered", "Improved", "Readmitted", "Transferred", "Critical") @($recoveredChance, $improvedChance, $readmitChance, $transferChance, $criticalChance)

    # Satisfaction score (1.0 - 5.0), inversely related to LOS, severity, billing
    $satRaw = 4.65 - ($los * 0.06) - ($severity * 0.10) - ($(if ($outcome -eq "Readmitted" -or $outcome -eq "Critical") { 0.45 } else { 0 })) + (Next-Normal 0 0.48)
    $satisfaction = [Math]::Round((Clamp $satRaw 1.2 5.0), 1)

    $cleanRows.Add([PSCustomObject]@{
        patient_id             = $patientId
        admission_date         = $admDate
        month                  = $monthLabel
        city                   = $cityName
        region                 = $city.Region
        department             = $deptName
        admission_type         = $admType
        insurance_type         = $insType
        gender                 = $gender
        age                    = $age
        outcome                = $outcome
        severity_score         = $severity
        length_of_stay         = $los
        lab_tests              = $labTests
        medication_cost        = $medCost
        total_billing          = $totalBilling
        bmi                    = $bmi
        systolic_bp            = $systolicBp
        heart_rate             = $heartRate
        insurance_coverage_pct = $coveragePct
        satisfaction           = $satisfaction
    })
}

# Export clean CSV
$cleanCsvPath = Join-Path $dataDir "hospital_patients_clean_2025.csv"
$cleanRows | Export-Csv -Path $cleanCsvPath -NoTypeInformation -Encoding UTF8

# Build realistic RAW dataset by introducing controlled imperfections
# (duplicates, missing values, inconsistent casing/whitespace, and impossible outliers)
$rawRows = [System.Collections.Generic.List[object]]::new()
foreach ($row in $cleanRows) {
    $rawRows.Add($row.PSObject.Copy())
}

# 1. Introduce missing values (blanks / "N/A")
$missAgeIdx = @(12, 47, 89, 134, 178, 219, 265, 312, 376, 428, 491, 540, 588, 603)
foreach ($i in $missAgeIdx) { $rawRows[$i].age = "" }

$missBmiIdx = @(5, 33, 61, 98, 121, 154, 199, 240, 287, 305, 349, 391, 412, 466, 513, 559, 594, 611)
foreach ($i in $missBmiIdx) { $rawRows[$i].bmi = "" }

$missBillIdx = @(18, 72, 145, 211, 294, 368, 444, 521, 577)
foreach ($i in $missBillIdx) { $rawRows[$i].total_billing = "" }

$missSatIdx = @(9, 27, 52, 84, 117, 163, 204, 249, 276, 333, 381, 439, 482, 529, 562, 608)
foreach ($i in $missSatIdx) { $rawRows[$i].satisfaction = "" }

$missBpIdx = @(23, 66, 111, 189, 255, 329, 405, 474, 548, 598)
foreach ($i in $missBpIdx) { $rawRows[$i].systolic_bp = "" }

$missInsIdx = @(14, 79, 168, 258, 355, 452, 537)
foreach ($i in $missInsIdx) { $rawRows[$i].insurance_type = "N/A" }

# 2. Introduce inconsistent whitespace / casing
$caseCityIdx = @(3, 29, 77, 125, 192, 244, 318, 399, 461, 518)
foreach ($i in $caseCityIdx) {
    $c = [string]$rawRows[$i].city
    if ($i % 2 -eq 0) { $rawRows[$i].city = "  $($c.ToLower()) " }
    else { $rawRows[$i].city = "$($c.ToUpper())  " }
}

$caseDeptIdx = @(11, 58, 103, 182, 271, 342, 419, 502)
foreach ($i in $caseDeptIdx) {
    $d = [string]$rawRows[$i].department
    if ($i % 2 -eq 0) { $rawRows[$i].department = " $($d.ToLower())  " }
    else { $rawRows[$i].department = "$($d.ToUpper()) " }
}

$caseGenderIdx = @(16, 94, 208, 321, 448, 565)
foreach ($i in $caseGenderIdx) {
    $g = [string]$rawRows[$i].gender
    $rawRows[$i].gender = if ($g -eq "Male") { "male" } elseif ($g -eq "Female") { "FEMALE " } else { "other" }
}

# 3. Introduce impossible outliers (to be capped/imputed during cleaning)
$rawRows[41].age = 152
$rawRows[187].age = -5
$rawRows[310].bmi = 94.5
$rawRows[455].total_billing = -2400

# 4. Append 18 exact duplicate rows
$dupIndices = @(7, 34, 62, 95, 128, 159, 196, 224, 267, 302, 348, 389, 421, 463, 498, 531, 566, 601)
foreach ($idx in $dupIndices) {
    $rawRows.Add($rawRows[$idx].PSObject.Copy())
}

# Export raw CSV
$rawCsvPath = Join-Path $dataDir "hospital_patients_raw_2025.csv"
$rawRows | Export-Csv -Path $rawCsvPath -NoTypeInformation -Encoding UTF8

# Write embedded_data.js so index.html works seamlessly via file:// AND http://
$rawText = [System.IO.File]::ReadAllText($rawCsvPath, [System.Text.Encoding]::UTF8)
# Strip UTF-8 BOM if present
$rawText = $rawText.TrimStart([char]0xFEFF)
# Remove outer quotes added unnecessarily? Export-Csv quotes all fields; standard RFC4180 parser handles it cleanly.
$escaped = $rawText.Replace('\', '\\').Replace('`', '\`').Replace('$', '\$')
$embeddedJs = "// Auto-generated from data/hospital_patients_raw_2025.csv by scripts/generate_data.ps1`n" +
              "// Synthetic healthcare admissions dataset created for interactive EDA dashboard demonstration.`n" +
              "window.RAW_CSV_DATASET = {`n" +
              "  filename: `"hospital_patients_raw_2025.csv`",`n" +
              "  csvText: ``" + $escaped + "```n" +
              "};`n"
$embeddedPath = Join-Path $dataDir "embedded_data.js"
[System.IO.File]::WriteAllText($embeddedPath, $embeddedJs, [System.Text.UTF8Encoding]::new($false))

Write-Host "Generated clean CSV: $cleanCsvPath ($($cleanRows.Count) rows)"
Write-Host "Generated raw CSV:   $rawCsvPath ($($rawRows.Count) rows)"
Write-Host "Generated JS bundle: $embeddedPath"
