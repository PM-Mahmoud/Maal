const { safeError } = require('../lib/safe-log');
const { sydneyDate } = require('../lib/market-brief');
const db = require('../db/planning');
const { buildPlanningSummary } = require('../lib/planning');
function options(body={}) { return { asOf:sydneyDate(), emergencyTargetMonths:Number(body.emergencyTargetMonths)||6, extraDebtPayment:Number(body.extraDebtPayment)||0, customDebtOrder:Array.isArray(body.customDebtOrder)?body.customDebtOrder:[], goalContributions:body.goalContributions||{} }; }
async function calculate(userId, config={}) { return buildPlanningSummary({ ...(await db.loadPlanningInputs(userId)), ...options(config) }); }
async function previewHandler(req,res){if(!req.session.userId)return res.status(401).json({error:'Not authenticated'});try{return res.json(await calculate(req.session.userId,req.query));}catch(e){console.error('/api/v1/planning:',safeError(e));return res.status(500).json({error:'Could not calculate your plan.'});}}
async function saveHandler(req,res){if(!req.session.userId)return res.status(401).json({error:'Not authenticated'});try{const config=req.body||{},summary=await calculate(req.session.userId,config),plan=await db.savePlan(req.session.userId,String(config.name||'My financial plan').slice(0,120),config,summary);return res.status(201).json({...plan,latest_summary:summary});}catch(e){console.error('/api/v1/planning:',safeError(e));return res.status(e.status||500).json({error:e.status===404?'Plan not found.':'Could not save your plan.'});}}
async function historyHandler(req,res){if(!req.session.userId)return res.status(401).json({error:'Not authenticated'});try{return res.json(await db.listPlans(req.session.userId));}catch(e){console.error('/api/v1/planning/history:',safeError(e));return res.status(500).json({error:'Could not load plan progress.'});}}
module.exports={calculate,previewHandler,saveHandler,historyHandler};
