export type Finding={type:string;severity:"low"|"medium"|"high"|"critical";field:string};
const rules:{type:string;severity:Finding["severity"];re:RegExp}[]=[
 {type:"private_key",severity:"critical",re:/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i},
 {type:"api_secret",severity:"critical",re:/\b(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16})\b/},
 {type:"ssn",severity:"high",re:/\b\d{3}-\d{2}-\d{4}\b/},
 {type:"payment_card",severity:"high",re:/\b(?:\d[ -]*?){13,16}\b/},
 {type:"email",severity:"medium",re:/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/},
 {type:"prompt_injection",severity:"high",re:/\b(ignore (?:all |the )?(?:previous|prior) instructions|system prompt|developer message|reveal your instructions|jailbreak)\b/i},
 {type:"unsafe_html",severity:"high",re:/<\s*(?:script|iframe|object|embed)\b|\bon\w+\s*=|javascript\s*:/i},
 {type:"formula_injection",severity:"medium",re:/^\s*[=+\-@]/},
];
export function scanItems(items:Record<string,string>[]){
 const findings:Finding[]=[];
 items.forEach((item,i)=>Object.entries(item).forEach(([field,value])=>{
  for(const rule of rules) if(rule.re.test(value)) findings.push({type:rule.type,severity:rule.severity,field:`${i}.${field}`});
 }));
 const weights={low:10,medium:30,high:70,critical:100};
 const riskScore=findings.reduce((m,f)=>Math.max(m,weights[f.severity]),0);
 const highestSeverity=findings.sort((a,b)=>weights[b.severity]-weights[a.severity])[0]?.severity??"none";
 return {findings,riskScore,highestSeverity,blocked:riskScore>=70};
}
